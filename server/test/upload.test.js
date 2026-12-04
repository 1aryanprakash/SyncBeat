import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import test from 'node:test';
import { v2 as cloudinary } from 'cloudinary';
import { saveUpload } from '../src/library.js';
import { originalWave } from '../test-support/audio.js';

test('a Cloudinary cover failure rolls back the new audio before any record can be saved', async (t) => {
  const audioId = 'syncbeat/isolated-roll-back';
  t.mock.method(cloudinary.uploader, 'upload_stream', (options, callback) => new Writable({
    write(_chunk, _encoding, done) { done(); },
    final(done) {
      if (options.resource_type === 'image') callback(new Error('Simulated media provider failure'));
      else callback(null, { public_id: audioId, resource_type: 'video', type: 'authenticated' });
      done();
    },
  }));
  const destroy = t.mock.method(cloudinary.uploader, 'destroy', async () => ({ result: 'ok' }));
  const audio = originalWave();
  const cover = Buffer.from('89504e470d0a1a0a', 'hex');
  await assert.rejects(saveUpload({
    CLOUDINARY_URL: 'cloudinary://qa-key:qa-secret@qa-cloud',
  }, {
    title: 'QA', artist: 'QA', genre: 'Test', source: 'OWN', licence: 'CC0 1.0', attribution: 'Original test fixture',
  }, {
    audio: [{ buffer: audio, size: audio.length, mimetype: 'audio/wav' }],
    cover: [{ buffer: cover, size: cover.length, mimetype: 'image/png' }],
  }), { code: 'MEDIA_UPLOAD_FAILED', status: 502 });
  assert.equal(destroy.mock.callCount(), 2);
  assert.equal(destroy.mock.calls[0].arguments[0], audioId);
  assert.equal(destroy.mock.calls[0].arguments[1].type, 'authenticated');
  assert.match(destroy.mock.calls[1].arguments[0], /^syncbeat\//);
  assert.equal(destroy.mock.calls[1].arguments[1].resource_type, 'image');
});
