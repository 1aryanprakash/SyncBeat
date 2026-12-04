import { Server } from 'socket.io';
import { z } from 'zod';
import { errorPayload, code, fail, id } from './http.js';
import { socketAuthError } from './auth.js';
import { Message } from './models/index.js';
import { assertHost, assertMember, isDJ, roomSerializer, same } from './rooms.js';
import { createRoomManager } from './manager.js';
import { applyPlayback } from './playback.js';
import { updateQueue } from './queue.js';

const empty = z.object({}).strict();
const emojis = ['🔥', '💚', '🎧', '✨', '🙌', '💜'];
const command = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['PLAY', 'PAUSE', 'SKIP']) }),
  z.object({ action: z.literal('SEEK'), positionMs: z.number().finite().min(0).max(86400000) }),
]);
const memberAction = z.object({ userId: id, action: z.enum(['DJ', 'LISTENER', 'MUTE', 'UNMUTE', 'KICK', 'BAN', 'TRANSFER']) });
const cleanMessage = (text) => text.replace(/\b(?:fuck|shit|bitch|asshole)\b/gi, (word) => '*'.repeat(word.length));

export function attachRealtime(server, config, auth) {
  const io = new Server(server, {
    cors: { origin: config.origins },
    allowRequest: (req, answer) => answer(null, !req.headers.origin || config.origins.includes(req.headers.origin)),
    maxHttpBufferSize: 16_384,
  });
  const manager = createRoomManager(io);
  const changeRoom = roomSerializer();
  io.use(async (socket, next) => {
    try {
      const token = z.string().max(2048).parse(socket.handshake.auth.token);
      const { user, session } = await auth.authenticate(token);
      socket.data.user = user;
      socket.data.token = token;
      socket.data.sessionId = String(session._id);
      socket.data.expiresAt = +session.expiresAt;
      next();
    } catch (error) {
      next(socketAuthError(error));
    }
  });

  io.on('connection', (socket) => {
    const windows = new Map();
    let expiry;
    function enforceExpiry() {
      const remaining = socket.data.expiresAt - Date.now();
      if (remaining <= 0) socket.disconnect(true);
      else {
        expiry = setTimeout(enforceExpiry, Math.min(remaining, 2_147_000_000));
        expiry.unref();
      }
    }
    enforceExpiry();
    function on(event, schema, handler, limit = 35, windowMs = 10_000, protectedEvent = true) {
      socket.on(event, async (payload, callback) => {
        const ack = typeof callback === 'function' ? callback : () => {};
        try {
          const now = Date.now();
          let window = windows.get(event);
          if (!window || window.until <= now) {
            window = { count: 0, until: now + windowMs };
            windows.set(event, window);
          }
          if (++window.count > limit) fail(429, 'RATE_LIMITED', 'Slow down and try again');
          const input = schema.parse(payload ?? {});
          if (protectedEvent) await auth.authenticate(socket.data.token);
          const data = await handler(input);
          ack({ success: true, data: data ?? {} });
        } catch (error) {
          const result = errorPayload(error);
          ack({ success: false, error: result.error });
          if (result.status === 401) socket.disconnect(true);
        }
      });
    }

    function inRoom(operation) {
      return (input) => {
        const { roomCode, user } = socket.data;
        if (!roomCode) fail(403, 'ROOM_REQUIRED', 'Join a room first');
        return manager.mutate(roomCode, async (room) => {
          if (!socket.connected || socket.data.roomCode !== roomCode) fail(403, 'ROOM_REQUIRED', 'Join a room first');
          const member = assertMember(room, user._id);
          return operation(room, user, input, member);
        });
      };
    }
    on('time:ping', z.object({ t0: z.number().finite() }), ({ t0 }) => {
      const data = { t0, serverNow: Date.now() };
      socket.emit('time:pong', data);
      return data;
    }, 40, 10_000, false);
    on('room:join', z.object({ code }), ({ code: roomCode }) => changeRoom(socket.id, async () => {
      if (socket.data.roomCode && socket.data.roomCode !== roomCode) await manager.detach(socket);
      return manager.mutate(roomCode, async (room) => {
        const data = await manager.join(room, socket.data.user, socket);
        const recent = await Message.find({ roomId: room._id, at: { $gt: new Date(Date.now() - 604800_000) } })
          .sort({ at: -1 }).limit(50).populate('userId', 'name avatar').lean();
        return { ...data, messages: recent.reverse() };
      });
    }), 12);
    on('room:leave', empty, (input) => changeRoom(socket.id, () => inRoom((room, user) => manager.leave(room, user._id))(input)));
    on('room:close', empty, inRoom(async (room, user) => {
      assertHost(room, user._id);
      await manager.close(room);
    }));
    on('playback:command', command, inRoom(async (room, _user, input, member) => {
      if (!isDJ(member)) fail(403, 'DJ_REQUIRED', 'Only the host or a DJ can control playback');
      await applyPlayback(room, input);
      return manager.publish(room);
    }), 24);
    const queueEvents = {
      add: z.object({ trackId: id }),
      vote: z.object({ itemId: id }),
      remove: z.object({ itemId: id }),
      reorder: z.object({ ids: z.array(id).max(100), version: z.number().int().min(0) }),
    };
    for (const [action, schema] of Object.entries(queueEvents)) {
      on('queue:' + action, schema, inRoom(async (room, user, input) => {
        await updateQueue(room, user, action, input);
        return manager.publish(room);
      }));
    }
    on('skip:vote', z.object({ playId: id }), inRoom(async (room, user, { playId }) => {
      if (!room.playback.trackId) fail(409, 'NO_TRACK', 'There is no song to skip');
      if (!same(room.playback.playId, playId)) fail(409, 'STALE_PLAYBACK', 'The room has moved to another track');
      if (room.skipVotes.some((voter) => same(voter, user._id))) room.skipVotes.pull(user._id);
      else room.skipVotes.push(user._id);
      await manager.checkSkip(room);
      return manager.publish(room);
    }));
    on('member:manage', memberAction, inRoom(async (room, user, input) => {
      assertHost(room, user._id);
      const target = assertMember(room, input.userId);
      if (target.role === 'HOST') fail(400, 'INVALID_TARGET', 'Choose another member');
      if (input.action === 'BAN') return manager.leave(room, input.userId, 'You were banned from this room', true);
      if (input.action === 'KICK') return manager.leave(room, input.userId, 'You were removed from this room');
      if (input.action === 'TRANSFER') {
        assertMember(room, user._id).role = 'DJ';
        target.role = 'HOST';
        room.hostId = target.userId;
      } else if (['MUTE', 'UNMUTE'].includes(input.action)) {
        target.muted = input.action === 'MUTE';
      } else {
        target.role = input.action;
      }
      return manager.publish(room, 'member:roleChanged');
    }));
    on('chat:message', z.object({ text: z.string().trim().min(1).max(500) }), inRoom(async (room, user, { text }, member) => {
      if (member.muted) fail(403, 'MUTED', 'The host muted your chat');
      const message = await Message.create({ roomId: room._id, userId: user._id, text: cleanMessage(text) });
      await message.populate('userId', 'name avatar');
      io.to(room.code).emit('chat:message', message);
    }), 6);
    on('chat:typing', z.object({ typing: z.boolean() }), inRoom((room, user, input, member) => {
      if (!member.muted) socket.to(room.code).emit('chat:typing', { userId: user._id, name: user.name, ...input });
    }));
    on('reaction', z.object({ emoji: z.enum(emojis) }), inRoom((room, user, input, member) => {
      if (member.muted) fail(403, 'MUTED', 'The host muted your reactions');
      io.to(room.code).emit('reaction', { ...input, userId: user._id });
    }), 10);
    on('client:drift', z.object({
      driftMs: z.number().min(-86400000).max(86400000),
      offsetMs: z.number().finite(),
      rttMs: z.number().min(0).max(10_000),
      rate: z.number().min(0.9).max(1.1),
      playId: id.optional(),
    }), inRoom(async (room, user, input) => {
      const hosts = await io.in(room.code).fetchSockets();
      for (const host of hosts) {
        if (same(host.data.user._id, room.hostId)) host.emit('client:drift', {
          socketId: socket.id, userId: user._id, name: user.name, at: Date.now(),
          driftMs: input.driftMs, offsetMs: input.offsetMs, rttMs: input.rttMs, rate: input.rate,
        });
      }
      if (input.playId) await manager.accountListening(room, user._id, input.playId);
    }));
    socket.on('disconnect', () => {
      clearTimeout(expiry);
      void manager.detach(socket).catch((error) => { if (error.status !== 404) console.error(error); });
    });
  });
  return { io, manager };
}
