import { readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import mongoose from 'mongoose';
import { z } from 'zod';
import { readConfig } from '../src/config.js';
import { Track } from '../src/models/index.js';
import { licenceInput, saveUpload } from '../src/library.js';
import { safeUrl } from '../src/http.js';

const manifestPath = process.argv[2];
if (!manifestPath) throw new Error('Usage: npm run seed -- path/to/verified-music.json');
const input = z.array(z.object({
  title: z.string().min(1).max(150), artist: z.string().min(1).max(150),
  album: z.string().max(150).default(''), genre: z.string().min(1).max(60),
  moods: z.array(z.string().min(1).max(60)).default([]),
  coverUrl: safeUrl.optional(), audioUrl: safeUrl.optional(),
  durationMs: z.number().int().positive().max(86400000).optional(),
  audioFile: z.string().optional(), mimeType: z.string().optional(),
  source: z.string(), sourceUrl: safeUrl.optional(), licence: z.string(),
  licenceUrl: safeUrl.optional(), attribution: z.string(),
})).min(1).parse(JSON.parse(await readFile(manifestPath, 'utf8')));
const config = readConfig();
for (const item of input) {
  licenceInput.parse(item);
  if (!item.audioFile && !(item.audioUrl && item.durationMs)) throw new Error('Each track needs either a local audio file or a verified HTTPS audio URL and duration');
}
await mongoose.connect(config.MONGO_URI);
try {
  for (const item of input) {
    const rights = licenceInput.parse(item);
    const key = { title: item.title, artist: item.artist, source: item.source, roomId: null };
    if (await Track.exists(key)) continue;
    if (item.audioFile) {
      const path = resolve(dirname(manifestPath), item.audioFile);
      const { size } = await stat(path);
      if (size > 25 * 1024 * 1024) throw new Error('Audio file exceeds 25 MB: ' + item.audioFile);
      const track = await saveUpload(config, { ...item, moods: item.moods.join(',') }, {
        audio: [{ buffer: await readFile(path), size, mimetype: item.mimeType || 'audio/mpeg' }],
      });
      if (item.coverUrl) await Track.updateOne({ _id: track._id }, { coverUrl: item.coverUrl });
    } else {
      const response = await fetch(item.audioUrl, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(15000) });
      await response.body?.cancel();
      if (response.status !== 206 || !response.headers.get('content-type')?.startsWith('audio/')) {
        throw new Error('Audio origin must serve audio with byte ranges: ' + item.title);
      }
      await Track.create({ ...item, ...rights });
    }
  }
  const field = (value) => String(value || '—').replace(/[\r\n]+/g, ' ').replaceAll('|', '\\|');
  const rows = input.map((item) => [item.title, item.artist, item.genre, item.sourceUrl || item.source,
    item.licence, item.licenceUrl, item.attribution].map(field).join(' | '));
  await writeFile(new URL('../../MUSIC.md', import.meta.url), [
    '# Music attribution', '', 'Generated from the operator-reviewed import manifest.', '',
    '| Track | Artist | Genre | Source | Licence | Licence URL | Attribution |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((row) => '| ' + row + ' |'), '',
  ].join('\n'));
  console.log('Reviewed', input.length, 'manifest entries across', new Set(input.map((item) => item.genre)).size, 'genres.');
} finally {
  await mongoose.disconnect();
}
