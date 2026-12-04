import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { createServer as viteServer } from 'vite';
import { v2 as cloudinary } from 'cloudinary';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { readConfig } from '../../server/src/config.js';
import { createRuntime } from '../../server/src/app.js';
import { Room, Track, User } from '../../server/src/models/index.js';
import { originalWave } from '../../server/test-support/audio.js';

const cloud = process.env.SYNCBEAT_QA_CLOUDINARY === '1';
const configuredMongo = process.env.SYNCBEAT_QA_MONGO === '1';
const prefix = 'syncbeat_qa_' + randomBytes(8).toString('hex');
const port = Number(process.env.SYNCBEAT_QA_PORT || 5199);
const origin = 'http://127.0.0.1:' + port;
const trackName = 'QA original recording';
const nextName = 'QA next recording';
const wave = originalWave(100);
const cloudWave = originalWave(50, 8000, 8);
const cover = await readFile(new URL('../../client/public/listen-together.webp', import.meta.url));
const media = createServer((req, res) => {
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  const start = range ? Number(range[1]) : 0;
  const end = range && range[2] ? Math.min(wave.length - 1, Number(range[2])) : wave.length - 1;
  if (start >= wave.length || end < start) return res.writeHead(416).end();
  const headers = { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': end + 1 - start };
  if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + wave.length;
  res.writeHead(range ? 206 : 200, headers);
  return res.end(req.method === 'HEAD' ? undefined : wave.subarray(start, end + 1));
});

let browser, runtime, frontend, temporaryMongo;
let stage = 'setup';
function begin(value) {
  stage = value;
  console.log('Checking ' + value);
}
async function cleanup() {
  const failures = [];
  const attempt = async (op) => { try { await op(); } catch { failures.push('QA cleanup operation failed'); } };
  await attempt(() => browser?.close());
  if (runtime) {
    runtime.manager.stop();
    await attempt(() => runtime.io.close());
  }
  await attempt(() => frontend?.close());
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === prefix) {
    if (cloud) {
      await attempt(async () => {
        const assets = await Track.find({ title: trackName }).select('+audioPublicId +coverPublicId').lean();
        for (const { audioPublicId, coverPublicId } of assets) {
          for (const [publicId, resource_type, type] of [[audioPublicId, 'video', 'authenticated'], [coverPublicId, 'image', 'upload']]) {
            if (!publicId) continue;
            await attempt(async () => {
              const removed = await cloudinary.uploader.destroy(publicId, { resource_type, type, timeout: 10_000 });
              assert.ok(['ok', 'not found'].includes(removed.result));
            });
          }
        }
      });
    }
    if (!failures.length) await attempt(() => mongoose.connection.dropDatabase());
  }
  await attempt(() => mongoose.disconnect());
  await attempt(() => temporaryMongo?.stop());
  if (media.listening) await attempt(() => new Promise((done) => media.close(done)));
  assert.deepEqual(failures, [], 'Temporary service or data cleanup failed');
}

async function playback(page, paused, at = 0) {
  try {
    await page.waitForFunction(({ paused, at }) => {
      const element = document.querySelector('.player audio');
      return element && element.paused === paused && element.currentTime >= at;
    }, { paused, at }, { timeout: 20000 });
  } catch (error) {
    const state = await page.locator('.player audio').evaluate((audio) => ({
      paused: audio.paused, time: audio.currentTime, duration: audio.duration,
      ready: audio.readyState, network: audio.networkState, mediaError: audio.error?.code,
      seekableEnd: audio.seekable.length ? audio.seekable.end(audio.seekable.length - 1) : null,
      metrics: document.querySelector('.metrics')?.innerText.replaceAll('\n', ' '),
    })).catch(() => null);
    console.error('Playback state:', JSON.stringify(state));
    throw error;
  }
}

try {
  media.listen(0, '127.0.0.1');
  await once(media, 'listening');
  if (!configuredMongo) temporaryMongo = await MongoMemoryServer.create();
  const uri = configuredMongo ? process.env.MONGO_URI : temporaryMongo.getUri();
  const config = readConfig({
    MONGO_URI: uri, JWT_SECRET: randomBytes(32).toString('hex'), CLIENT_URL: origin, NODE_ENV: 'test',
    CLOUDINARY_URL: cloud ? process.env.CLOUDINARY_URL : undefined,
  });
  if (cloud && !config.CLOUDINARY_URL) throw new Error('Cloudinary QA requires CLOUDINARY_URL in server/.env');
  await mongoose.connect(uri, { dbName: prefix, serverSelectionTimeoutMS: 15000 });
  assert.equal(mongoose.connection.name, prefix);
  runtime = createRuntime(config);
  runtime.server.listen(0, '127.0.0.1');
  await once(runtime.server, 'listening');
  process.env.SYNCBEAT_PROXY_TARGET = 'http://127.0.0.1:' + runtime.server.address().port;
  process.env.VITE_API_URL = '/api/v1';
  process.env.VITE_SOCKET_URL = origin;
  frontend = await viteServer({
    root: resolve('client'), configFile: resolve('client/vite.config.js'),
    server: { host: '127.0.0.1', port, strictPort: true },
  });
  await frontend.listen();
  const localTrack = {
    artist: 'QA artist', genre: 'Test', durationMs: 100_000, attribution: 'Original QA tone',
    source: 'OWN', licence: 'Original recording — permission granted',
    audioUrl: 'http://127.0.0.1:' + media.address().port + '/tone.wav',
  };
  await Track.create({ ...localTrack, title: nextName });
  if (!cloud) await Track.create({ ...localTrack, title: trackName });
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, headless: true });
  const host = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const mobile = await browser.newPage({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
  const tablet = await browser.newPage({ viewport: { width: 768, height: 1024 } });
  const pages = [host, mobile, tablet];
  await mobile.addInitScript(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 300000;
  });
  const pageErrors = [];
  for (const page of pages) page.on('pageerror', (error) => pageErrors.push(error.name));

  begin('authentication and protected routes');
  await mobile.goto(origin + '/library');
  await mobile.getByRole('heading', { name: 'Welcome back' }).waitFor();
  await host.goto(origin);
  await host.locator('h1').filter({ hasText: 'Good music.' }).waitFor();
  assert.equal((await host.request.get(origin + '/listen-together.webp')).status(), 200);
  await host.getByRole('link', { name: 'Get started' }).click();
  await host.getByLabel('Name', { exact: true }).fill('QA Host');
  await host.getByLabel('Email').fill('qa-host@example.test');
  await host.getByLabel('Password', { exact: true }).fill('qa-run-password');
  await host.getByLabel('Confirm password').fill('qa-run-password');
  await host.getByRole('button', { name: 'Create account' }).click();
  await host.getByRole('link', { name: 'My profile' }).waitFor();
  await host.goto(origin + '/admin');
  await host.getByRole('alert').filter({ hasText: 'Administrator access required' }).waitFor();
  await User.updateOne({ email: 'qa-host@example.test' }, { role: 'ADMIN' });
  await host.reload();
  await host.getByRole('heading', { name: 'Admin dashboard' }).waitFor();

  if (cloud) {
    begin('Cloudinary upload form fields');
    const uploadForm = host.locator('form.upload-form');
    const field = (name) => uploadForm.locator('[name="' + name + '"]');
    await field('audio').setInputFiles({ name: 'original.wav', mimeType: 'audio/wav', buffer: cloudWave });
    await field('cover').setInputFiles({ name: 'original.webp', mimeType: 'image/webp', buffer: cover });
    for (const [name, value] of Object.entries({ title: trackName, artist: 'QA artist', album: 'QA album',
      genre: 'Test', moods: 'Calm, Focus', attribution: 'Original QA tone' })) {
      await field(name).fill(value);
    }
    await field('licence').selectOption('Original recording — permission granted');
    await host.route('**/api/v1/admin/tracks', async (route) => {
      if (route.request().method() === 'POST') await wait(500);
      await route.continue();
    });
    begin('Cloudinary upload request and progress indicator');
    await host.getByRole('button', { name: 'Upload track' }).click();
    await host.getByRole('progressbar', { name: 'File upload progress' }).waitFor();
    const response = await host.waitForResponse((response) => response.url().endsWith('/api/v1/admin/tracks') && response.request().method() === 'POST', { timeout: 150000 });
    begin('Cloudinary metadata and authenticated byte ranges');
    const result = await response.json();
    assert.equal(response.status(), 201, result.error?.code);
    assert.equal(result.data.title, trackName);
    assert.equal(result.data.durationMs, 50000);
    assert.equal(result.data.audioUrl, undefined);
    assert.equal(result.data.audioPublicId, undefined);
    const stored = await Track.findById(result.data._id).select('+audioUrl +audioPublicId +coverPublicId').lean();
    assert.ok(stored.audioPublicId && stored.coverPublicId && stored.audioUrl.startsWith('https://'));
    const token = await host.evaluate(() => localStorage.getItem('syncbeat-session'));
    const ticket = await host.request.get(origin + '/api/v1/tracks/' + stored._id + '/ticket', {
      headers: { Authorization: 'Bearer ' + token },
    });
    assert.equal(ticket.status(), 200);
    const { data } = await ticket.json();
    const slice = await host.request.get(origin + '/api/v1' + data.path, { headers: { Range: 'bytes=0-31' } });
    assert.equal(slice.status(), 206);
    assert.match(slice.headers()['content-range'], /^bytes 0-31\//);
    assert.ok((await slice.body()).length === 32);
  }

  begin('library filtering and preview');
  await host.getByRole('link', { name: 'Music library' }).click();
  await host.getByRole('heading', { name: 'Music library' }).waitFor();
  await host.getByRole('textbox', { name: 'Search by song or artist' }).fill(trackName);
  await host.getByRole('heading', { name: trackName }).waitFor();
  await host.getByRole('combobox', { name: 'Genre' }).selectOption('Test');
  await host.getByRole('button', { name: 'Preview ' + trackName }).click();
  await host.waitForFunction(() => document.querySelector('.library audio')?.currentTime > 0.2);
  await host.getByRole('button', { name: 'Pause preview' }).click();
  await host.getByRole('link', { name: 'My profile' }).click();
  await host.getByRole('heading', { name: 'Your profile' }).waitFor();
  await host.getByRole('link', { name: 'Discover' }).click();

  begin('room creation, queue and two late joins');
  await host.getByRole('button', { name: 'Create a room' }).first().click();
  await host.getByLabel('Room name').fill('QA listening room');
  await host.getByRole('button', { name: 'Create room', exact: true }).click();
  await host.getByRole('heading', { name: 'QA listening room' }).waitFor();
  const roomUrl = host.url();
  const code = new URL(roomUrl).pathname.split('/').at(-1);
  await host.getByRole('button', { name: 'Browse tracks' }).click();
  for (const name of [trackName, nextName]) {
    await host.getByRole('button', { name: 'Queue ' + name }).click();
    await host.locator('.queue-list').getByText(name, { exact: true }).waitFor();
  }
  await host.getByRole('button', { name: 'Close', exact: true }).click();
  begin('host starts the first track');
  await host.getByRole('button', { name: 'Play in room' }).click();
  await host.getByRole('button', { name: 'Tap to start listening' }).click();
  await playback(host, false, 1);
  for (const [page, name] of [[mobile, 'QA Mobile'], [tablet, 'QA Tablet']]) {
    begin(name + ' joins the playing room');
    await page.goto(roomUrl + '?invite=1');
    await page.getByLabel('Display name').fill(name);
    await page.getByRole('button', { name: 'Join as guest' }).click();
    await page.getByRole('heading', { name: trackName }).waitFor();
    await page.getByRole('button', { name: 'Tap to start listening' }).click();
    await playback(page, false, 1);
    assert.ok(await page.getByRole('button', { name: 'Pause room playback' }).isDisabled());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  }

  begin('pause, seek, resume, volume and reconnect');
  await host.getByRole('button', { name: 'Pause room playback' }).click();
  await Promise.all(pages.map((page) => playback(page, true)));
  const slider = host.getByRole('slider', { name: 'Track position' });
  const box = await slider.boundingBox();
  const seek = (ratio) => slider.click({ position: { x: box.width * ratio, y: box.height / 2 } });
  const forward = cloud ? 0.32 : 0.2;
  await seek(forward);
  await Promise.all(pages.map((page) => playback(page, true, 12)));
  await seek(cloud ? 0.12 : 0.07);
  await Promise.all(pages.map((page) => page.waitForFunction(() => {
    const audio = document.querySelector('.player audio');
    return audio.paused && audio.currentTime > 3 && audio.currentTime < 10;
  })));
  await seek(forward);
  await Promise.all(pages.map((page) => playback(page, true, 12)));
  await host.getByRole('button', { name: 'Play in room' }).click();
  await Promise.all(pages.map((page) => playback(page, false, 12)));
  await host.getByRole('slider', { name: 'Device volume' }).press('Home');
  assert.equal(await host.locator('.player audio').evaluate((audio) => audio.muted), true);
  assert.equal(await mobile.locator('.player audio').evaluate((audio) => audio.muted), false);
  await host.getByRole('slider', { name: 'Device volume' }).press('End');
  const prior = [...runtime.io.sockets.sockets.values()].find((socket) => socket.data.user.name === 'QA Mobile');
  assert.ok(prior);
  prior.conn.close();
  const reconnectDeadline = Date.now() + 10000;
  while (![...runtime.io.sockets.sockets.values()].some((socket) => socket.id !== prior.id && socket.data.roomCode === code && socket.data.user.name === 'QA Mobile')) {
    assert.ok(Date.now() < reconnectDeadline, 'Mobile client did not reconnect to the room');
    await wait(100);
  }
  await playback(mobile, false, 12);

  begin('drift sampling with three independent contexts');
  const samples = pages.map(() => []);
  for (let index = 0; index < 13; index++) {
    if (index) await wait(1000);
    const values = await Promise.all(pages.map((page) => page.locator('.metrics .drift').innerText()));
    values.forEach((value, context) => {
      const measured = /(-?\d+) ms drift/.exec(value);
      if (measured) samples[context].push(Math.abs(Number(measured[1])));
    });
  }
  assert.ok(samples.every((values) => values.length >= 10), 'Missing playback drift samples');
  const drift = samples.map((values) => ({ samples: values.length, median: [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)], max: Math.max(...values) }));
  console.log('Local Chromium drift (host, 360px with +5min, 768px):', JSON.stringify(drift));

  begin('chat delivery and literal markup');
  for (const page of pages) await page.getByRole('button', { name: 'Chat', exact: true }).click();
  const message = '<b>QA chat is plain text</b>';
  await mobile.getByRole('textbox', { name: 'Message' }).fill(message);
  await mobile.getByRole('button', { name: 'Send' }).click();
  for (const page of pages) await page.getByText(message, { exact: true }).waitFor();
  assert.equal(await host.locator('.message b').count(), 0);
  const chatEntry = host.locator('.message').filter({ hasText: message });
  assert.equal(await chatEntry.locator('strong').innerText(), 'QA Mobile');
  assert.ok(Number.isFinite(Date.parse(await chatEntry.locator('time').getAttribute('datetime'))));
  begin('refresh with a saved session and chat history');
  await tablet.reload();
  await tablet.getByRole('heading', { name: trackName }).waitFor();
  await tablet.getByRole('button', { name: 'Tap to start listening' }).click();
  await playback(tablet, false, 12);
  await tablet.getByRole('button', { name: 'Chat', exact: true }).click();
  await tablet.getByText(message, { exact: true }).waitFor();
  begin('queue advance across all clients');
  await host.getByRole('button', { name: 'Skip track' }).click();
  await Promise.all(pages.map((page) => page.getByRole('heading', { name: nextName }).waitFor()));
  await Promise.all(pages.map((page) => playback(page, false, 0.5)));
  begin('room leave and logout');
  for (const page of [mobile, tablet]) {
    await page.getByRole('button', { name: 'Leave room' }).click();
    await page.locator('h1').filter({ hasText: 'Good music.' }).waitFor();
  }
  assert.equal((await Room.findOne({ code })).members.length, 1);
  await host.getByRole('button', { name: 'Sign out' }).click();
  await host.locator('.topbar').getByRole('link', { name: 'Sign in' }).waitFor();
  assert.equal(await host.evaluate(() => localStorage.getItem('syncbeat-session')), null);
  assert.deepEqual(pageErrors, []);
  console.log('Browser QA passed (' + (cloud ? 'live Cloudinary' : 'isolated local audio') + ', ' + (configuredMongo ? 'configured MongoDB with isolated database' : 'temporary MongoDB') + ').');
} catch (error) {
  // Browser request errors can contain signed media URLs. Keep QA output limited to the failed stage and error type.
  console.error('Browser QA failed during ' + stage + ' (' + error.name + ').');
  const firstLine = error.message.split('\n')[0];
  if (/^(locator\.|page\.|expect |assert)/.test(firstLine)) {
    console.error(firstLine.replace(/https?:\/\/[^\s"'<>]+/g, '[url]'));
  }
  const locator = /^\s*- waiting for (?:getBy|locator\()[^\n]*/m.exec(error.message);
  if (locator) console.error(locator[0].trim());
  if (error.name === 'AssertionError' && Number.isFinite(error.actual) && Number.isFinite(error.expected)) {
    console.error('Observed:', error.actual, 'Expected:', error.expected);
  }
  process.exitCode = 1;
} finally {
  await cleanup();
}
