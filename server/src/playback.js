import mongoose from 'mongoose';
import { Track } from './models/index.js';
import { fail } from './http.js';
import { sortedQueue } from './rooms.js';

export const START_LEAD_MS = 300;

export function expectedPosition(state, duration, now = Date.now()) {
  const elapsed = state.isPlaying ? Math.max(0, now - state.updatedAtServer) : 0;
  return Math.min(duration, Math.max(0, state.positionMs + elapsed));
}

export function transition(state, command, duration, now = Date.now()) {
  if ((command.action === 'PLAY' && state.isPlaying) || (command.action === 'PAUSE' && !state.isPlaying)) return null;
  const next = { ...state, version: state.version + 1, updatedAtServer: now };
  next.positionMs = expectedPosition(state, duration, now);
  if (command.action === 'SEEK') next.positionMs = Math.min(duration, Math.max(0, command.positionMs));
  if (command.action === 'PAUSE') next.isPlaying = false;
  if (command.action === 'PLAY') {
    next.isPlaying = true;
    if (next.positionMs >= duration) next.positionMs = 0;
    next.updatedAtServer += START_LEAD_MS;
  }
  return next;
}

export async function advance(room, isPlaying, now = Date.now()) {
  const ordered = sortedQueue(room);
  const tracks = await Track.find({ _id: { $in: ordered.map((item) => item.trackId) }, isActive: true }).select('_id').lean();
  const available = new Set(tracks.map((track) => String(track._id)));
  const next = ordered.find((item) => available.has(String(item.trackId)));
  if (ordered.length) {
    room.queue = ordered.filter((item) => item !== next && available.has(String(item.trackId)));
    room.queueVersion += 1;
  }
  if (!room.queue.length) room.manualOrder = false;
  room.skipVotes = [];
  room.playback = {
    trackId: next?.trackId || null,
    addedBy: next?.addedBy,
    playId: next && new mongoose.Types.ObjectId(),
    positionMs: 0,
    isPlaying: Boolean(next && isPlaying),
    updatedAtServer: now + (next && isPlaying ? START_LEAD_MS : 0),
    version: room.playback.version + 1,
  };
}

export async function applyPlayback(room, command) {
  const state = room.playback;
  if (command.action === 'SKIP' || command.action === 'PLAY' && !state.trackId) {
    await advance(room, command.action === 'PLAY' || state.isPlaying);
    return;
  }
  if (!state.trackId) fail(409, 'NO_TRACK', 'Add a song first');
  const track = await Track.findById(state.trackId).select('durationMs isActive').lean();
  if (!track?.isActive) {
    await advance(room, state.isPlaying);
    return;
  }
  const next = transition(state.toObject(), command, track.durationMs);
  if (next) room.playback = next;
}
