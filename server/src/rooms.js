import { Router } from 'express';
import { randomInt } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { Room, RoomHistory, Visit } from './models/index.js';
import { code, fail, ok, pageInput, paginate, escapeRegex, safeUrl } from './http.js';

const membersPath = 'members.userId';
const publicMemberFields = 'name avatar isGuest';
const trackFields = 'title artist album genre moods durationMs coverUrl source licence licenceUrl attribution';

export const same = (a, b) => a != null && b != null && String(a._id || a) === String(b._id || b);
export const findMember = (room, userId) => room.members.find((member) => same(member.userId, userId));
export const isDJ = (member) => ['HOST', 'DJ'].includes(member?.role);

export function assertMember(room, userId) {
  const member = findMember(room, userId);
  if (!member || room.bans.some((entry) => same(entry, userId))) fail(403, 'ROOM_FORBIDDEN', 'Room membership is required');
  return member;
}
export function assertHost(room, userId) {
  if (assertMember(room, userId).role !== 'HOST') fail(403, 'HOST_REQUIRED', 'Only the host can do that');
}
export async function getRoom(roomCode) {
  const room = await Room.findOne({ code: roomCode, status: 'ACTIVE' });
  if (!room) fail(404, 'ROOM_NOT_FOUND', 'This listening room is unavailable');
  return room;
}

export function sortedQueue(room) {
  const queue = Array.from(room.queue);
  if (room.manualOrder) return queue;
  return queue.sort((a, b) => b.votes.length - a.votes.length || a.addedAt - b.addedAt || String(a._id).localeCompare(String(b._id)));
}
export function hostSuccessor(members) {
  return [...members].sort((a, b) => Number(b.role === 'DJ') - Number(a.role === 'DJ') || a.joinedAt - b.joinedAt || String(a.userId).localeCompare(String(b.userId)))[0];
}
export async function makeSnapshot(room, active, online = active) {
  const populated = await Room.findById(room._id)
    .populate(membersPath, publicMemberFields)
    .populate('playback.trackId', trackFields)
    .populate('queue.trackId', trackFields)
    .populate('queue.addedBy playback.addedBy', publicMemberFields)
    .lean();
  const { bans, __v, ...data } = populated;
  data.queue = sortedQueue(data);
  data.members = data.members.filter((member) => member.userId).map((member) => ({ ...member, online: online.has(String(member.userId._id)) }));
  data.skip = skipProgress(room, active);
  data.serverNow = Date.now();
  return data;
}
export function skipProgress(room, active) {
  const voters = room.skipVotes.filter((userId) => active.has(String(userId)));
  return { voters, votes: voters.length, needed: Math.ceil(active.size * room.settings.skipThresholdPct / 100), active: active.size };
}

export function roomSerializer() {
  const jobs = new Map();
  return async (key, operation) => {
    const previous = jobs.get(key) || Promise.resolve();
    const job = previous.catch(() => {}).then(operation);
    jobs.set(key, job);
    try {
      return await job;
    } finally {
      if (jobs.get(key) === job) jobs.delete(key);
    }
  };
}

const roomInput = z.object({
  name: z.string().trim().min(2).max(60),
  visibility: z.enum(['PUBLIC', 'PRIVATE']).default('PUBLIC'),
  coverUrl: safeUrl.or(z.literal('')).optional(),
});
const settingsInput = roomInput.partial().extend({
  visibility: z.enum(['PUBLIC', 'PRIVATE']).optional(),
  whoCanAdd: z.enum(['EVERYONE', 'DJS', 'HOST']).optional(),
  skipThresholdPct: z.coerce.number().int().min(1).max(100).optional(),
});

export function roomRoutes(auth, manager) {
  const router = Router();
  router.get('/public', async (req, res) => {
    const page = pageInput.parse(req.query);
    const data = await paginate(Room, {
      status: 'ACTIVE', visibility: 'PUBLIC', name: { $regex: escapeRegex(page.search), $options: 'i' },
    }, page, 'code name coverUrl playback.trackId playback.isPlaying');
    await Room.populate(data.items, { path: 'playback.trackId', select: 'title artist coverUrl' });
    data.items = data.items.map((room) => ({ ...room, listeners: manager.active(room.code).size }));
    ok(res, { ...data, liveListeners: manager.listenerCount() });
  });
  const invitationLimit = rateLimit({
    windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(Object.assign(new Error('Too many invitations'), { status: 429 })),
  });
  router.post('/:code/guest', invitationLimit, async (req, res) => {
    const roomCode = code.parse(req.params.code);
    await getRoom(roomCode);
    ok(res, await auth.issueGuest(req.body?.name), 201);
  });
  router.use(auth.requireAuth);
  router.post('/', async (req, res) => {
    if (req.user.isGuest) fail(403, 'ACCOUNT_REQUIRED', 'Create an account to host a room');
    const input = roomInput.parse(req.body);
    const room = await Room.create({
      ...input, code: randomInt(36 ** 8).toString(36).padStart(8, '0').toUpperCase(),
      hostId: req.user._id, members: [{ userId: req.user._id, role: 'HOST' }], emptySince: new Date(),
    });
    await manager.recordVisit(room, req.user._id);
    await manager.schedule(room);
    ok(res, { code: room.code }, 201);
  });
  router.post('/:code/join', async (req, res) => {
    const roomCode = code.parse(req.params.code);
    ok(res, await manager.mutate(roomCode, async (room) => manager.join(room, req.user)));
  });
  router.post('/:code/leave', async (req, res) => {
    await manager.mutate(code.parse(req.params.code), (room) => manager.leave(room, req.user._id));
    ok(res, {});
  });
  router.get('/:code', async (req, res) => {
    const room = await getRoom(code.parse(req.params.code));
    assertMember(room, req.user._id);
    ok(res, await manager.snapshot(room));
  });
  router.patch('/:code/settings', async (req, res) => {
    const changes = settingsInput.parse(req.body);
    const data = await manager.mutate(code.parse(req.params.code), async (room) => {
      assertHost(room, req.user._id);
      const { whoCanAdd, skipThresholdPct, ...details } = changes;
      room.set(details);
      if (whoCanAdd) room.settings.whoCanAdd = whoCanAdd;
      if (skipThresholdPct) room.settings.skipThresholdPct = skipThresholdPct;
      await manager.checkSkip(room);
      return manager.publish(room, 'room:settingsUpdated');
    });
    ok(res, data);
  });
  router.get('/:code/history', async (req, res) => {
    const room = await getRoom(code.parse(req.params.code));
    assertMember(room, req.user._id);
    const page = pageInput.parse(req.query);
    const data = await paginate(RoomHistory, { roomId: room._id }, { ...page, sort: '-startedAt' });
    await RoomHistory.populate(data.items, [
      { path: 'trackId', select: trackFields }, { path: 'addedBy', select: publicMemberFields },
    ]);
    ok(res, data);
  });
  return router;
}

export const recordVisit = (room, userId) => Visit.updateOne(
  { roomId: room._id, userId }, { $set: { joinedAt: new Date() } }, { upsert: true },
);
