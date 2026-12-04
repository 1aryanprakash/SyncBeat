import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { parseBuffer } from 'music-metadata';
import { v2 as cloudinary } from 'cloudinary';
import multer from 'multer';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { Track, Room } from './models/index.js';
import { code, escapeRegex, fail, HttpError, id, ok, pageInput, paginate, safeUrl } from './http.js';
import { assertHost, assertMember, findMember, getRoom } from './rooms.js';
import { requireAdmin } from './auth.js';

const audioMimes = ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/opus',
  'audio/wav', 'audio/wave', 'audio/x-wav', 'audio/flac', 'audio/x-flac', 'audio/webm', 'application/octet-stream'];
const imageMimes = ['image/jpeg', 'image/png', 'image/webp'];
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 2, fields: 12, fieldSize: 2048, parts: 14 },
  fileFilter(_req, file, callback) {
    const allowed = file.fieldname === 'audio' ? audioMimes : imageMimes;
    if (!allowed.includes(file.mimetype)) {
      return callback(new HttpError(415, 'UNSUPPORTED_FILE', 'Choose a supported audio or cover format'));
    }
    callback(null, true);
  },
}).fields([{ name: 'audio', maxCount: 1 }, { name: 'cover', maxCount: 1 }]);
const uploadLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  keyGenerator: (req) => String(req.user._id),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => next(new HttpError(429, 'UPLOAD_RATE_LIMITED', 'Upload limit reached. Try again in a few minutes.')),
});

export const licenceInput = z.object({
  source: z.enum(['JAMENDO', 'FMA', 'PIXABAY', 'OWN']),
  sourceUrl: safeUrl.optional(),
  licence: z.enum(['CC0 1.0', 'CC BY 3.0', 'CC BY 4.0', 'CC BY-SA 3.0', 'CC BY-SA 4.0', 'CC BY-NC 3.0', 'CC BY-NC 4.0', 'CC BY-NC-SA 3.0', 'CC BY-NC-SA 4.0', 'Pixabay Content License', 'Original recording — permission granted']),
  licenceUrl: safeUrl.optional(),
  attribution: z.string().trim().min(3).max(500),
}).refine((value) => value.source === 'OWN' || Boolean(value.sourceUrl && value.licenceUrl), 'An external recording needs its source and licence URLs')
  .refine((value) => value.licence !== 'Original recording — permission granted' || value.source === 'OWN', 'Original recordings must use the OWN source')
  .refine((value) => value.licence !== 'Pixabay Content License' || value.source === 'PIXABAY', 'Pixabay licence requires a Pixabay source');

const metadataInput = z.object({
  title: z.string().trim().max(150).optional(),
  artist: z.string().trim().max(150).optional(),
  album: z.string().trim().max(150).optional(),
  genre: z.string().trim().min(1).max(60),
  moods: z.string().max(300).default('').transform((value) => [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))]),
});

function configureCloudinary(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'cloudinary:' || !url.hostname || !url.username || !url.password) throw new Error();
    cloudinary.config({
      cloud_name: url.hostname, api_key: decodeURIComponent(url.username),
      api_secret: decodeURIComponent(url.password), secure: true,
    });
  } catch {
    fail(503, 'MEDIA_UNCONFIGURED', 'Cloudinary credentials are missing or invalid');
  }
}

function validCover({ buffer, mimetype }) {
  if (mimetype === 'image/jpeg') return buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (mimetype === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
}

export async function saveUpload(config, fields, files, userId, roomId = null) {
  const rights = licenceInput.parse(fields);
  const input = metadataInput.parse(fields);
  const audio = files?.audio?.[0];
  const cover = files?.cover?.[0];
  if (!audio) fail(400, 'AUDIO_REQUIRED', 'Choose an audio file');
  if (cover && cover.size > 5 * 1024 * 1024) fail(413, 'COVER_TOO_LARGE', 'Cover artwork must be 5 MB or smaller');
  if (cover && !validCover(cover)) fail(415, 'INVALID_COVER', 'The cover file does not match its image format');
  let metadata;
  try {
    metadata = await parseBuffer(audio.buffer, { size: audio.size }, { duration: true });
  } catch {
    fail(415, 'INVALID_AUDIO', 'The audio file could not be decoded');
  }
  const durationMs = Math.round(metadata.format.duration * 1000);
  if (!metadata.format.codec || !metadata.format.numberOfChannels || !Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 86400000) {
    fail(415, 'INVALID_AUDIO', 'The file must contain audio with a usable duration');
  }
  const title = input.title || metadata.common.title;
  const artist = input.artist || metadata.common.artist;
  if (!title || !artist) fail(400, 'METADATA_REQUIRED', 'Enter a title and artist');
  configureCloudinary(config.CLOUDINARY_URL);
  const uploaded = [];
  async function send(buffer, resourceType, type) {
    const entry = { public_id: 'syncbeat/' + randomUUID(), resource_type: resourceType, type };
    uploaded.push(entry);
    try {
      const asset = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({ ...entry, overwrite: false, timeout: 120_000 },
          (error, result) => error ? reject(error) : resolve(result));
        stream.once('error', reject);
        stream.end(buffer);
      });
      Object.assign(entry, { public_id: asset.public_id, resource_type: asset.resource_type, type: asset.type });
      return asset;
    } catch {
      fail(502, 'MEDIA_UPLOAD_FAILED', 'Cloudinary could not save this file. Check the media configuration and try again.');
    }
  }
  let track;
  try {
    const audioAsset = await send(audio.buffer, 'video', 'authenticated');
    const imageAsset = cover && await send(cover.buffer, 'image', 'upload');
    const audioUrl = cloudinary.url(audioAsset.public_id, {
      resource_type: 'video', type: 'authenticated', format: audioAsset.format,
      version: audioAsset.version, sign_url: true, secure: true,
    });
    track = await Track.create({
      ...rights, ...input, title, artist, album: input.album || metadata.common.album || '',
      durationMs, audioUrl, coverUrl: imageAsset?.secure_url, uploadedBy: userId, roomId,
      audioPublicId: audioAsset.public_id, coverPublicId: imageAsset?.public_id, audioCodec: metadata.format.codec,
    });
  } catch (error) {
    const cleanup = await Promise.allSettled(uploaded.map((asset) => cloudinary.uploader.destroy(asset.public_id, {
      resource_type: asset.resource_type, type: asset.type, timeout: 10_000,
    })));
    if (cleanup.some((result) => result.status === 'rejected' || !['ok', 'not found'].includes(result.value?.result))) {
      console.warn('Cloudinary could not remove one or more assets from a failed upload');
    }
    throw error;
  }
  const { audioUrl, audioPublicId, coverPublicId, ...result } = track.toObject();
  return result;
}

const streamAudience = 'syncbeat-stream';
async function assertTrackAccess(track, userId) {
  if (!track?.isActive) fail(404, 'TRACK_NOT_FOUND', 'This track is unavailable');
  if (!track.roomId) return;
  const room = await Room.findOne({ _id: track.roomId, status: 'ACTIVE' });
  if (!room) fail(404, 'TRACK_NOT_FOUND', 'This track is unavailable');
  assertMember(room, userId);
}
export function libraryRoutes(config, auth) {
  const router = Router();
  router.get('/tracks/:id/stream', async (req, res) => {
    const trackId = id.parse(req.params.id);
    let ticket;
    try {
      ticket = jwt.verify(z.string().max(2048).parse(req.query.ticket), config.JWT_SECRET, { audience: streamAudience, algorithms: ['HS256'] });
      if (ticket.sub !== trackId) throw new Error('Wrong track');
    } catch {
      fail(401, 'STREAM_EXPIRED', 'Request a fresh audio ticket');
    }
    const { user } = await auth.authenticateSession(ticket.sid, ticket.uid);
    const track = await Track.findById(trackId).select('+audioUrl').lean();
    await assertTrackAccess(track, user._id);
    const range = req.get('Range');
    if (range && !/^bytes=(\d+-\d*|-\d+)$/.test(range)) fail(416, 'INVALID_RANGE', 'Only a single byte range is supported');
    const controller = new AbortController();
    const close = () => controller.abort();
    res.once('close', close);
    try {
      const response = await fetch(track.audioUrl, {
        method: req.method, headers: range ? { Range: range, 'Accept-Encoding': 'identity' } : { 'Accept-Encoding': 'identity' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]),
      }).catch(() => fail(502, 'MEDIA_UNAVAILABLE', 'Could not reach audio storage'));
      if (![200, 206, 416].includes(response.status)) {
        await response.body?.cancel();
        fail(502, 'MEDIA_UNAVAILABLE', 'Audio storage did not return the track');
      }
      const contentType = response.headers.get('content-type');
      if (response.ok && !/^(audio\/|video\/|application\/octet-stream\b)/i.test(contentType || '')) {
        await response.body?.cancel();
        fail(502, 'MEDIA_UNAVAILABLE', 'Audio storage returned a non-media response');
      }
      for (const field of ['content-type', 'content-range', 'content-length', 'accept-ranges']) {
        const value = response.headers.get(field);
        if (value) res.set(field, value);
      }
      res.set('Cache-Control', 'private, no-store');
      res.status(response.status);
      if (response.body && req.method !== 'HEAD') await pipeline(Readable.fromWeb(response.body), res);
      else res.end();
    } catch (error) {
      if (controller.signal.aborted) return;
      throw error;
    } finally {
      res.off('close', close);
    }
  });
  router.get('/tracks', auth.requireAuth, async (req, res) => {
    const input = pageInput.extend({
      genre: z.string().trim().max(60).optional(),
      mood: z.string().trim().max(60).optional(),
      room: code.optional(),
    }).parse(req.query);
    const scope = [{ roomId: null }];
    if (input.room) {
      const room = await getRoom(input.room);
      if (findMember(room, req.user._id)) scope.push({ roomId: room._id });
    }
    const base = { isActive: true, $or: scope };
    const search = { $regex: escapeRegex(input.search), $options: 'i' };
    const query = { $and: [base, { $or: [{ title: search }, { artist: search }] }] };
    if (input.genre) query.genre = input.genre;
    if (input.mood) query.moods = input.mood;
    const [page, genres, moods] = await Promise.all([
      paginate(Track, query, input), Track.distinct('genre', base), Track.distinct('moods', base),
    ]);
    ok(res, { ...page, genres: genres.sort(), moods: moods.sort() });
  });
  router.get('/tracks/:id/ticket', auth.requireAuth, async (req, res) => {
    const trackId = id.parse(req.params.id);
    await assertTrackAccess(await Track.findById(trackId), req.user._id);
    const ttl = Math.min(config.STREAM_URL_TTL_SEC, Math.floor((req.session.expiresAt - Date.now()) / 1000));
    if (ttl < 1) fail(401, 'UNAUTHENTICATED', 'Please sign in again');
    const ticket = jwt.sign({ sid: String(req.session._id), uid: String(req.user._id) }, config.JWT_SECRET, {
      subject: trackId, audience: streamAudience, expiresIn: ttl, algorithm: 'HS256',
    });
    res.set('Cache-Control', 'no-store');
    ok(res, { path: '/tracks/' + trackId + '/stream?ticket=' + encodeURIComponent(ticket), expiresInMs: ttl * 1000 });
  });
  router.post('/admin/tracks', auth.requireAuth, requireAdmin, uploadLimit, upload, async (req, res) => {
    ok(res, await saveUpload(config, req.body, req.files, req.user._id), 201);
  });
  router.post('/rooms/:code/tracks', auth.requireAuth, async (req, _res, next) => {
    req.room = await getRoom(code.parse(req.params.code));
    assertHost(req.room, req.user._id);
    next();
  }, uploadLimit, upload, async (req, res) => {
    assertHost(await getRoom(req.room.code), req.user._id);
    ok(res, await saveUpload(config, req.body, req.files, req.user._id, req.room._id), 201);
  });
  return router;
}
