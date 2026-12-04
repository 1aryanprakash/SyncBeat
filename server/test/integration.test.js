import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { io as client } from 'socket.io-client';
import { createRuntime } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { Room, Track, User, RoomHistory } from '../src/models/index.js';
import { originalWave } from '../test-support/audio.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const password = 'integration-password';

test('persistent auth, private media and multi-client synchronized room flow', { timeout: 60000 }, async (t) => {
  const mongo = process.env.TEST_MONGO_URI ? null : await MongoMemoryServer.create();
  const uri = process.env.TEST_MONGO_URI || mongo.getUri();
  const dbName = 'syncbeat_test_' + Date.now();
  const config = readConfig({ MONGO_URI: uri, JWT_SECRET: 'integration-test-key-32-bytes-minimum', NODE_ENV: 'test' });
  await mongoose.connect(uri, { dbName });
  const { app, server, io, manager } = createRuntime(config);
  const sockets = [];
  const media = createServer((req, res) => {
    const range = req.headers.range;
    if (range === 'bytes=0-15') {
      res.writeHead(206, { 'Content-Type': 'audio/wav', 'Content-Range': 'bytes 0-15/100', 'Content-Length': '16', 'Accept-Ranges': 'bytes' });
      return res.end(Buffer.alloc(16));
    }
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': '100', 'Accept-Ranges': 'bytes' });
    res.end(Buffer.alloc(100));
  });
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    manager.stop();
    await io.close();
    await new Promise((resolve) => media.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await mongo?.stop();
  });
  server.listen(0, '127.0.0.1');
  media.listen(0, '127.0.0.1');
  await Promise.all([once(server, 'listening'), once(media, 'listening')]);
  const url = 'http://127.0.0.1:' + server.address().port;
  const api = request(app);
  const route = (path) => '/api/v1' + path;
  const bearer = (session) => 'Bearer ' + session.token;
  const makeUser = async (name) => {
    const result = await api.post(route('/auth/register')).send({ name, email: name.toLowerCase() + '@example.test', password }).expect(201);
    return result.body.data;
  };
  const call = (socket, event, data = {}) => socket.timeout(4000).emitWithAck(event, data);
  const connect = async (token) => {
    const socket = client(url, { auth: { token }, forceNew: true, reconnection: false });
    sockets.push(socket);
    await socket.timeout(2000).emitWithAck('time:ping', { t0: Date.now() });
    return socket;
  };

  assert.equal((await api.get(route('/health'))).status, 200);
  const corsAllowed = await api.options(route('/tracks'))
    .set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'GET').expect(204);
  assert.equal(corsAllowed.headers['access-control-allow-origin'], 'http://localhost:5173');
  const corsDenied = await api.get(route('/health')).set('Origin', 'https://untrusted.example.test').expect(200);
  assert.equal(corsDenied.headers['access-control-allow-origin'], undefined);
  const [host, dj, listener] = await Promise.all(['Host', 'DJ', 'Listener'].map(makeUser));
  await api.post(route('/auth/register')).send({ name: 'Duplicate', email: 'HOST@example.test', password }).expect(409);
  await api.get(route('/auth/me')).set('Authorization', bearer(listener)).expect(200);
  await api.get(route('/auth/me')).set('Authorization', bearer({ token: 'bad' })).expect(401);
  const expired = jwt.sign({}, config.JWT_SECRET, {
    issuer: 'syncbeat', audience: 'syncbeat-session', subject: host.user._id,
    jwtid: jwt.decode(host.token).jti, expiresIn: -1,
  });
  await api.get(route('/auth/me')).set('Authorization', bearer({ token: expired })).expect(401);
  await api.post(route('/auth/login')).send({ email: 'host@example.test', password: 'wrong-password' }).expect(401);
  await api.post(route('/auth/login')).send({ email: 'host@example.test', password }).expect(200);
  assert.notEqual((await User.findById(host.user._id).select('+passwordHash')).passwordHash, password);
  await api.get(route('/admin/stats')).set('Authorization', bearer(host)).expect(403);
  await api.get(route('/tracks')).expect(401);
  await api.get(route('/tracks/invalid/ticket')).set('Authorization', bearer(host)).expect(400);
  await api.get(route('/tracks/' + new mongoose.Types.ObjectId() + '/ticket')).set('Authorization', bearer(host)).expect(404);
  await User.updateOne({ _id: host.user._id }, { role: 'ADMIN' });
  await api.get(route('/admin/stats')).set('Authorization', bearer(host)).expect(200);
  await api.post(route('/admin/tracks')).set('Authorization', bearer(listener)).expect(403);
  const audio = (buffer) => ({ buffer, options: { filename: 'sample.wav', contentType: 'audio/wav' } });
  const uploadTrack = (file) => api.post(route('/admin/tracks'))
    .set('Authorization', bearer(host))
    .field('title', 'Upload QA').field('artist', 'Test').field('genre', 'Test')
    .field('source', 'OWN').field('licence', 'CC0 1.0').field('attribution', 'Original fixture')
    .attach('audio', file.buffer, file.options);
  const invalidAudio = await uploadTrack(audio(Buffer.from('invalid audio'))).expect(415);
  assert.equal(invalidAudio.body.error.code, 'INVALID_AUDIO');
  const invalidCover = await uploadTrack(audio(originalWave()))
    .attach('cover', Buffer.from('not a cover'), { filename: 'cover.png', contentType: 'image/png' }).expect(415);
  assert.equal(invalidCover.body.error.code, 'INVALID_COVER');
  await uploadTrack(audio(Buffer.alloc(25 * 1024 * 1024 + 1))).expect(413);
  const unconfigured = await uploadTrack(audio(originalWave())).expect(503);
  assert.equal(unconfigured.body.error.code, 'MEDIA_UNCONFIGURED');
  assert.equal(await Track.countDocuments({ title: 'Upload QA' }), 0);

  const { body } = await api.post(route('/rooms')).set('Authorization', bearer(host)).send({ name: 'Private studio', visibility: 'PRIVATE' }).expect(201);
  const code = body.data.code;
  assert.equal((await api.get(route('/rooms/public'))).body.data.items.length, 0);
  await api.get(route('/rooms/' + code)).set('Authorization', bearer(listener)).expect(403);
  const room = await Room.findOne({ code });
  const base = { artist: 'Integration fixture', genre: 'Test', durationMs: 4000,
    source: 'OWN', licence: 'Original recording — permission granted', attribution: 'Test only',
    audioUrl: 'http://127.0.0.1:' + media.address().port + '/audio.wav' };
  const [first, second, privateTrack] = await Track.create([
    { ...base, title: 'First' }, { ...base, title: 'Second', durationMs: 10000 },
    { ...base, title: 'Private', roomId: room._id },
  ]);
  const library = await api.get(route('/tracks?search=First&genre=Test')).set('Authorization', bearer(listener)).expect(200);
  assert.deepEqual(library.body.data.items.map(({ title }) => title), ['First']);
  assert.equal(library.body.data.items[0].audioUrl, undefined);
  const recovered = await Room.create({
    code: 'RECOVERY', name: 'Recovered room', hostId: host.user._id,
    members: [{ userId: host.user._id, role: 'HOST' }],
    playback: { trackId: first._id, isPlaying: true, updatedAtServer: Date.now() - 8000, version: 7 },
    queue: [{ trackId: second._id, addedBy: host.user._id }],
  });
  await manager.recover();
  let recoveredRoom;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    recoveredRoom = await Room.findById(recovered._id);
    if (recoveredRoom.playback.version === 8) break;
    await delay(25);
  }
  assert.equal(String(recoveredRoom.playback.trackId), second.id);
  assert.equal(recoveredRoom.playback.version, 8);
  await api.get(route('/tracks/' + privateTrack.id + '/ticket')).set('Authorization', bearer(listener)).expect(403);

  const [a, b, c] = await Promise.all([host, dj, listener].map(({ token }) => connect(token)));
  const bad = client(url, { auth: { token: 'invalid' }, reconnection: false });
  sockets.push(bad);
  assert.equal((await once(bad, 'connect_error'))[0].data.code, 'UNAUTHENTICATED');
  for (const socket of [a, b]) assert.equal((await call(socket, 'room:join', { code })).success, true);
  const secondTab = await connect(dj.token);
  assert.equal((await call(secondTab, 'room:join', { code })).data.skip.active, 2);
  secondTab.disconnect();

  const { body: signed } = await api.get(route('/tracks/' + privateTrack.id + '/ticket')).set('Authorization', bearer(dj)).expect(200);
  const ticketPath = signed.data.path;
  const segment = await api.get(route(ticketPath)).set('Range', 'bytes=0-15').expect(206);
  assert.equal(segment.headers['content-range'], 'bytes 0-15/100');
  assert.equal(segment.headers['content-length'], '16');
  await api.get(route('/tracks/' + first.id + '/stream')).expect(401);

  const edits = await Promise.all([
    call(a, 'queue:add', { trackId: first.id }),
    call(b, 'queue:add', { trackId: second.id }),
  ]);
  assert.equal(edits.every((result) => result.success), true);
  const queue = (await Room.findOne({ code })).queue;
  assert.equal(queue.length, 2);
  const firstItem = queue.find((item) => String(item.trackId) === first.id);
  const firstVote = await call(b, 'queue:vote', { itemId: firstItem.id });
  assert.equal(firstVote.data.queue[0]._id, firstItem.id);
  assert.equal(firstVote.data.queue[0].votes.length, 1);
  assert.equal((await call(b, 'queue:vote', { itemId: firstItem.id })).data.queue.find((item) => item._id === firstItem.id).votes.length, 0);
  assert.equal((await call(b, 'playback:command', { action: 'PLAY' })).error.code, 'DJ_REQUIRED');
  assert.equal((await call(a, 'member:manage', { userId: dj.user._id, action: 'DJ' })).success, true);
  assert.equal((await call(b, 'queue:reorder', { ids: queue.map((item) => item.id), version: 0 })).error.code, 'STALE_QUEUE');
  const latest = await Room.findOne({ code });
  const reordered = await call(b, 'queue:reorder', {
    ids: [firstItem.id, ...queue.filter((item) => item.id !== firstItem.id).map((item) => item.id)], version: latest.queueVersion,
  });
  assert.equal(reordered.data.manualOrder, true);

  const playbackBroadcast = once(b, 'playback:state');
  const play = await call(a, 'playback:command', { action: 'PLAY' });
  assert.equal(play.data.playback.trackId._id, first.id);
  const [broadcast] = await playbackBroadcast;
  assert.equal(broadcast.trackId, first.id);
  assert.equal(broadcast.isPlaying, true);
  const late = await call(c, 'room:join', { code });
  assert.equal(late.data.playback.version, play.data.playback.version);
  assert.equal(late.data.skip.active, 3);
  assert.equal(late.data.skip.needed, 2);
  assert.equal((await call(c, 'queue:remove', { itemId: play.data.queue[0]._id })).error.code, 'QUEUE_FORBIDDEN');
  const seek = await call(b, 'playback:command', { action: 'SEEK', positionMs: 1000 });
  assert.equal(seek.data.playback.positionMs, 1000);
  const skip = { playId: seek.data.playback.playId };
  const votes = await Promise.all([call(a, 'skip:vote', skip), call(c, 'skip:vote', skip), call(b, 'skip:vote', skip)]);
  const advanced = votes.find((result) => result.data?.playback.trackId?._id === second.id);
  assert.ok(advanced);
  assert.equal(advanced.data.playback.version, seek.data.playback.version + 1);
  assert.equal(advanced.data.skip.votes, 0);
  assert.equal(advanced.data.queue.length, 0);
  assert.equal(votes.filter((result) => result.error?.code === 'STALE_PLAYBACK').length, 1);
  assert.equal(await RoomHistory.countDocuments({ roomId: room._id }), 2);

  const chatBroadcast = once(c, 'chat:message');
  assert.equal((await call(b, 'chat:message', { text: '  ' })).error.code, 'VALIDATION_ERROR');
  assert.equal((await call(b, 'chat:message', { text: 'hell yes' })).success, true);
  assert.equal((await chatBroadcast)[0].text, 'hell yes');
  const reaction = once(a, 'reaction');
  assert.equal((await call(c, 'reaction', { emoji: '🔥' })).success, true);
  assert.equal((await reaction)[0].emoji, '🔥');

  const endEvent = once(c, 'playback:state');
  const nearEnd = await call(b, 'playback:command', { action: 'SEEK', positionMs: 9990 });
  assert.equal((await endEvent)[0].version, nearEnd.data.playback.version);
  let persisted;
  for (let i = 0; i < 20; i += 1) {
    persisted = await Room.findOne({ code });
    if (!persisted.playback.trackId) break;
    await delay(25);
  }
  assert.equal(persisted.playback.trackId, null);
  assert.equal(persisted.playback.version, nearEnd.data.playback.version + 1);
  assert.equal((await RoomHistory.findOne({ roomId: room._id, trackId: second._id })).skipped, false);

  assert.equal((await call(a, 'room:leave')).data.hostId, dj.user._id);
  assert.equal((await call(b, 'member:manage', { userId: listener.user._id, action: 'BAN' })).success, true);
  await api.post(route('/rooms/' + code + '/join')).set('Authorization', bearer(listener)).expect(403);
  await api.post(route('/auth/logout')).set('Authorization', bearer(dj)).expect(200);
  await api.get(route(ticketPath)).expect(401);
  await api.get(route('/auth/me')).set('Authorization', bearer(dj)).expect(401);

  const destinations = await Promise.all(['One', 'Two'].map(async (name) => {
    const response = await api.post(route('/rooms')).set('Authorization', bearer(host)).send({ name }).expect(201);
    return response.body.data.code;
  }));
  const switched = await Promise.all(destinations.map((destination) => call(a, 'room:join', { code: destination })));
  assert.ok(switched.every((result) => result.success));
  const connection = io.sockets.sockets.get(a.id);
  assert.equal(destinations.filter((destination) => connection.rooms.has(destination)).length, 1);
  assert.ok(connection.rooms.has(connection.data.roomCode));

  const emptyRoom = await Room.create({ code: 'EMPTYSNS', name: 'Expired empty room', emptySince: new Date(Date.now() - 660000) });
  await manager.schedule(emptyRoom);
  for (let attempt = 0; attempt < 20; attempt++) {
    if ((await Room.findById(emptyRoom._id)).status === 'CLOSED') break;
    await delay(25);
  }
  assert.equal((await Room.findById(emptyRoom._id)).status, 'CLOSED');

  let limited;
  for (let attempt = 0; attempt < 41; attempt++) {
    limited = await api.get(route('/auth/me'));
    if (limited.status === 429) break;
  }
  assert.equal(limited?.status, 429);
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
});
