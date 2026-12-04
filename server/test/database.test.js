import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { databaseStartupMessage } from '../src/database.js';
import { readConfig } from '../src/config.js';

test('startup messages distinguish local connectivity, DNS and authentication without showing connection secrets', () => {
  const uri = 'mongodb://user:fake-password@127.0.0.1:27017/syncbeat';
  const connection = new Error(uri);
  const dns = Object.assign(new Error(uri), { code: 'ENOTFOUND' });
  const auth = Object.assign(new Error(uri), { code: 18 });
  assert.match(databaseStartupMessage(connection, uri), /local MongoDB service/);
  assert.match(databaseStartupMessage(connection, 'mongodb+srv://other.example.test/db'), /Atlas IP access list/);
  assert.match(databaseStartupMessage({ cause: dns }, uri), /DNS lookup failed/);
  const authMessage = databaseStartupMessage({ reason: { servers: new Map([['server', { error: auth }]]) } }, uri);
  assert.match(authMessage, /authentication failed/);
  assert.doesNotMatch(authMessage, /fake-password|127\.0\.0\.1/);
});

test('Mongo connection timeout is configurable with a safe default', () => {
  const env = { MONGO_URI: 'mongodb://127.0.0.1/test', JWT_SECRET: 'temporary-test-key-of-at-least-32-chars' };
  assert.equal(readConfig(env).MONGO_CONNECT_TIMEOUT_MS, 15000);
  assert.equal(readConfig({ ...env, MONGO_CONNECT_TIMEOUT_MS: '2500' }).MONGO_CONNECT_TIMEOUT_MS, 2500);
  assert.throws(() => readConfig({ ...env, MONGO_CONNECT_TIMEOUT_MS: '1' }), /MONGO_CONNECT_TIMEOUT_MS/);
});

test('the actual API process exits with a safe diagnostic when MongoDB cannot be reached', async () => {
  const reserved = createServer().listen(0, '127.0.0.1');
  await once(reserved, 'listening');
  const port = reserved.address().port;
  await new Promise((resolve) => reserved.close(resolve));
  const entry = fileURLToPath(new URL('../src/server.js', import.meta.url));
  await assert.rejects(promisify(execFile)(process.execPath, [entry], {
    timeout: 12000,
    env: {
      ...process.env, MONGO_URI: 'mongodb://qa:private-placeholder@127.0.0.1:' + port + '/qa',
      MONGO_CONNECT_TIMEOUT_MS: '1000', JWT_SECRET: 'temporary-test-key-of-at-least-32-chars',
    },
  }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Start the local MongoDB service/);
    assert.doesNotMatch(error.stderr, /private-placeholder|mongodb:\/\//);
    return true;
  });
});
