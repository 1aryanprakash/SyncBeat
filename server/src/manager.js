import { Room, Track, RoomHistory, Listening } from './models/index.js';
import { fail } from './http.js';
import { advance } from './playback.js';
import { assertMember, findMember, getRoom, hostSuccessor, makeSnapshot, recordVisit, roomSerializer, same, skipProgress } from './rooms.js';

const EMPTY_MS = 600_000;
const RECONNECT_MS = 30_000;

export function createRoomManager(io) {
  const serialize = roomSerializer();
  const presence = new Map();
  const reconnecting = new Map();
  const closing = new Map();
  const ending = new Map();
  let stopped = false;

  function online(code) {
    return new Set(presence.get(code)?.keys());
  }
  function active(code) {
    return new Set([...online(code), ...(reconnecting.get(code)?.keys() || [])]);
  }
  const snapshot = (room) => makeSnapshot(room, active(room.code), online(room.code));
  const mutate = (code, operation) => serialize(code, async () => operation(await getRoom(code)));
  const listenerCount = () => new Set([...presence.values()].flatMap((users) => [...users.keys()])).size;

  function updateTimer(registry, code, at, action) {
    clearTimeout(registry.get(code));
    registry.delete(code);
    if (stopped || at == null) return;
    const timer = setTimeout(() => {
      if (registry.get(code) !== timer) return;
      registry.delete(code);
      action().catch((error) => {
        if (error.status !== 404) {
          console.error('Room timer failed', code, error.message);
          updateTimer(registry, code, Date.now() + 5000, action);
        }
      });
    }, Math.max(0, at - Date.now()));
    timer.unref();
    registry.set(code, timer);
  }

  async function schedule(room) {
    if (room.status !== 'ACTIVE') {
      updateTimer(ending, room.code, null);
      updateTimer(closing, room.code, null);
      return;
    }
    const { code, playback } = room;
    updateTimer(closing, code, room.emptySince ? +room.emptySince + EMPTY_MS : null, () =>
      mutate(code, async (current) => {
        if (!active(code).size && current.emptySince && +current.emptySince + EMPTY_MS <= Date.now()) await close(current);
      }));
    if (!playback.isPlaying || !playback.trackId) {
      updateTimer(ending, code, null);
      return;
    }
    const track = await Track.findById(playback.trackId).select('durationMs isActive').lean();
    const endAt = track?.isActive ? playback.updatedAtServer + track.durationMs - playback.positionMs : Date.now();
    const version = playback.version;
    updateTimer(ending, code, endAt, () => mutate(code, async (current) => {
      if (current.playback.version !== version || !current.playback.isPlaying) return;
      await advance(current, true);
      await publish(current, 'track:end');
    }));
  }

  async function publish(room, event) {
    const previous = await Room.findById(room._id).select('playback queueVersion').lean();
    room.revision += 1;
    await room.save();
    const before = previous?.playback;
    const after = room.playback;
    if (before?.playId && (!same(before.playId, after.playId) || room.status === 'CLOSED')) {
      await RoomHistory.updateOne({ _id: before.playId }, { $set: { endedAt: new Date(), skipped: event !== 'track:end' } });
    }
    if (after.playId && after.isPlaying) {
      await RoomHistory.updateOne({ _id: after.playId }, { $setOnInsert: {
        roomId: room._id, trackId: after.trackId, addedBy: after.addedBy, startedAt: new Date(after.updatedAtServer),
      } }, { upsert: true });
    }
    await schedule(room);
    const data = await snapshot(room);
    if (before?.version !== after.version) io.to(room.code).emit('playback:state', { ...data.playback, trackId: data.playback.trackId?._id || null });
    if (previous?.queueVersion !== room.queueVersion) io.to(room.code).emit('queue:updated', { queue: data.queue, version: room.queueVersion });
    if (event && event !== 'track:end') io.to(room.code).emit(event, { code: room.code, revision: data.revision });
    io.to(room.code).emit('skip:progress', data.skip);
    io.to(room.code).emit('room:snapshot', data);
    return data;
  }

  async function checkSkip(room) {
    const progress = skipProgress(room, active(room.code));
    if (room.playback.trackId && progress.needed > 0 && progress.votes >= progress.needed) await advance(room, true);
  }

  async function join(room, user, socket) {
    const userId = String(user._id);
    if (room.bans.some((ban) => same(ban, userId))) fail(403, 'BANNED', 'You are banned from this room');
    const isNew = !findMember(room, userId);
    if (isNew && room.members.length >= 200) fail(409, 'ROOM_FULL', 'This room is full');
    if (socket) {
      if (!socket.connected) fail(409, 'SOCKET_LEFT', 'Reconnect to join the room');
      await socket.join(room.code);
      if (!socket.connected) fail(409, 'SOCKET_LEFT', 'Reconnect to join the room');
      socket.data.roomCode = room.code;
      const users = presence.get(room.code) || new Map();
      const sockets = users.get(userId) || new Set();
      sockets.add(socket.id);
      users.set(userId, sockets);
      presence.set(room.code, users);
      const pending = reconnecting.get(room.code);
      clearTimeout(pending?.get(userId));
      pending?.delete(userId);
      if (!pending?.size) reconnecting.delete(room.code);
      room.emptySince = undefined;
    }
    if (isNew) {
      const role = room.hostId ? 'LISTENER' : 'HOST';
      if (role === 'HOST') room.hostId = user._id;
      room.members.push({ userId: user._id, role });
      await recordVisit(room, user._id);
    }
    return publish(room, isNew || socket && presence.get(room.code).get(userId).size === 1 ? 'member:joined' : undefined);
  }

  function removeSocket(code, userId, socketId) {
    const users = presence.get(code);
    const sockets = users?.get(userId);
    sockets?.delete(socketId);
    if (!sockets?.size) users?.delete(userId);
    if (!users?.size) presence.delete(code);
    return !sockets?.size;
  }
  function evict(code, userId, reason) {
    for (const socketId of presence.get(code)?.get(userId) || []) {
      const socket = io.sockets.sockets.get(socketId);
      socket?.emit('room:evicted', { code, message: reason });
      if (socket) {
        socket.data.roomCode = undefined;
        void socket.leave(code);
      }
    }
    presence.get(code)?.delete(userId);
    if (!presence.get(code)?.size) presence.delete(code);
    const pending = reconnecting.get(code);
    clearTimeout(pending?.get(userId));
    pending?.delete(userId);
    if (!pending?.size) reconnecting.delete(code);
  }

  async function leave(room, userIdValue, reason = 'You left the room', ban = false) {
    const userId = String(userIdValue);
    assertMember(room, userId);
    room.members = room.members.filter((member) => !same(member.userId, userId));
    if (ban) room.bans.addToSet(userId);
    room.skipVotes = room.skipVotes.filter((voter) => !same(voter, userId));
    if (same(room.hostId, userId)) {
      const successor = hostSuccessor(room.members);
      room.hostId = successor?.userId;
      if (successor) successor.role = 'HOST';
    }
    evict(room.code, userId, reason);
    if (!active(room.code).size) room.emptySince ||= new Date();
    await checkSkip(room);
    return publish(room, 'member:left');
  }

  async function detach(socket) {
    const { roomCode, user } = socket.data;
    if (!roomCode || stopped) return;
    socket.data.roomCode = undefined;
    const userId = String(user._id);
    await socket.leave(roomCode);
    await mutate(roomCode, async (room) => {
      if (!removeSocket(roomCode, userId, socket.id)) return;
      const pending = reconnecting.get(roomCode) || new Map();
      const timer = setTimeout(() => {
        mutate(roomCode, async (current) => {
          if (pending.get(userId) !== timer) return;
          pending.delete(userId);
          if (!pending.size) reconnecting.delete(roomCode);
          current.skipVotes = current.skipVotes.filter((voter) => !same(voter, userId));
          if (same(current.hostId, userId)) {
            const successor = hostSuccessor(current.members.filter((member) => online(roomCode).has(String(member.userId))));
            if (successor) {
              findMember(current, userId).role = 'DJ';
              successor.role = 'HOST';
              current.hostId = successor.userId;
            }
          }
          if (!active(roomCode).size) current.emptySince ||= new Date(Date.now() - RECONNECT_MS);
          await checkSkip(current);
          await publish(current, 'member:left');
        }).catch((error) => { if (error.status !== 404) console.error(error); });
      }, RECONNECT_MS);
      timer.unref();
      pending.set(userId, timer);
      reconnecting.set(roomCode, pending);
      await publish(room);
    });
  }

  async function close(room) {
    room.status = 'CLOSED';
    room.playback.isPlaying = false;
    room.playback.version += 1;
    await publish(room, 'room:closed');
    for (const userId of active(room.code)) evict(room.code, userId, 'This room has ended');
  }

  async function recover() {
    for await (const room of Room.find({ status: 'ACTIVE' }).cursor()) {
      if (!room.emptySince) {
        room.emptySince = new Date();
        await room.save();
      }
      await schedule(room);
    }
  }

  async function accountListening(room, userId, playId) {
    if (!room.playback.isPlaying || !same(room.playback.playId, playId) || room.playback.updatedAtServer > Date.now()) return;
    const key = { userId, playId };
    const now = new Date();
    const previous = await Listening.findOne(key).lean();
    const elapsed = previous ? now - previous.heardAt : 0;
    if (previous && elapsed < 3500) return;
    await Listening.updateOne(key, {
      $set: { heardAt: now },
      $setOnInsert: { trackId: room.playback.trackId, roomId: room._id },
      $inc: { milliseconds: elapsed <= 7500 ? elapsed : 0 },
    }, { upsert: true });
  }

  function stop() {
    stopped = true;
    for (const timer of [...closing.values(), ...ending.values()]) clearTimeout(timer);
    for (const users of reconnecting.values()) for (const timer of users.values()) clearTimeout(timer);
  }

  function revokeUser(userId) {
    for (const socket of io.sockets.sockets.values()) {
      if (same(socket.data.user._id, userId)) socket.disconnect(true);
    }
  }

  function revokeSession(sessionId) {
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.sessionId === sessionId) socket.disconnect(true);
    }
  }

  return { active, online, listenerCount, mutate, snapshot, schedule, publish, checkSkip, join, leave, detach, close, recover, stop, recordVisit, accountListening, revokeUser, revokeSession };
}
