import test from 'node:test';
import assert from 'node:assert/strict';
import { selectClock } from '../../client/src/sync/clock.js';
import { correction, expectedPosition as clientPosition } from '../../client/src/sync/driftLoop.js';
import { transition, expectedPosition, START_LEAD_MS } from '../src/playback.js';
import { hostSuccessor, roomSerializer, skipProgress, sortedQueue } from '../src/rooms.js';

test('clock selects the median offset of the three lowest RTT samples', () => {
  const samples = [
    { rtt: 80, offset: 100 }, { rtt: 13, offset: -300005 }, { rtt: 35, offset: 540 },
    { rtt: 9, offset: -300002 }, { rtt: 15, offset: -300003 }, { rtt: 75, offset: 1 },
  ];
  assert.deepEqual(selectClock(samples), { offsetMs: -300003, rttMs: 13 });
  assert.throws(() => selectClock(samples.slice(0, 2)));
});

test('server and browser agree before start, after start and beyond duration', () => {
  const state = { positionMs: 2000, isPlaying: true, updatedAtServer: 1000 };
  for (const [now, expected] of [[800, 2000], [5000, 6000], [20000, 10000]]) {
    assert.equal(expectedPosition(state, 10000, now), expected);
    assert.equal(clientPosition(state, 10000, now), expected);
  }
  assert.equal(clientPosition({ ...state, isPlaying: false }, 10000, 9000), 2000);
});

test('soft, hard and no correction obey exact thresholds', () => {
  assert.deepEqual(correction(60), { seek: false, rate: 1 });
  assert.deepEqual(correction(500), { seek: false, rate: 0.97 });
  assert.deepEqual(correction(-61), { seek: false, rate: 1.03 });
  assert.deepEqual(correction(-501), { seek: true, rate: 1 });
});

test('commands preserve time, schedule starts and increment versions', () => {
  const state = { isPlaying: false, positionMs: 2200, version: 1, updatedAtServer: 500 };
  const playing = transition(state, { action: 'PLAY' }, 10000, 1000);
  assert.equal(playing.updatedAtServer, 1000 + START_LEAD_MS);
  assert.equal(playing.version, 2);
  assert.equal(transition(playing, { action: 'PLAY' }, 10000), null);
  const paused = transition(playing, { action: 'PAUSE' }, 10000, 3300);
  assert.equal(paused.positionMs, 4200);
  assert.equal(paused.isPlaying, false);
  const seek = transition(paused, { action: 'SEEK', positionMs: 15000 }, 10000, 4000);
  assert.equal(seek.positionMs, 10000);
  assert.equal(seek.version, 4);
});

test('queue tie breaks, manual order, host succession and ceiling skip threshold', () => {
  const queue = [
    { _id: 'b', votes: [], addedAt: new Date(30) },
    { _id: 'c', votes: ['u'], addedAt: new Date(30) },
    { _id: 'a', votes: [], addedAt: new Date(30) },
    { _id: 'd', votes: [], addedAt: new Date(29) },
  ];
  assert.deepEqual(sortedQueue({ queue }).map((item) => item._id), ['c', 'd', 'a', 'b']);
  assert.deepEqual(sortedQueue({ queue, manualOrder: true }), queue);
  assert.equal(hostSuccessor([
    { role: 'LISTENER', joinedAt: 1 }, { role: 'DJ', joinedAt: 9 }, { role: 'DJ', joinedAt: 6 },
  ]).joinedAt, 6);
  assert.deepEqual(skipProgress({ settings: { skipThresholdPct: 60 }, skipVotes: ['a', 'c'] }, new Set(['a', 'b'])), {
    voters: ['a'], votes: 1, needed: 2, active: 2,
  });
});

test('room serialization continues after a rejected operation', async () => {
  const mutate = roomSerializer();
  const order = [];
  const first = mutate('room', async () => {
    order.push('first');
    await new Promise((resolve) => setTimeout(resolve, 15));
    order.push('failed');
    throw Error('expected');
  });
  const second = mutate('room', async () => { order.push('second'); });
  const third = mutate('another', async () => { order.push('parallel'); });
  const [result] = await Promise.allSettled([first, second, third]);
  assert.equal(result.status, 'rejected');
  assert.deepEqual(order, ['first', 'parallel', 'failed', 'second']);
});
