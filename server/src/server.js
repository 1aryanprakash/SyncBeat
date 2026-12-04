import mongoose from 'mongoose';
import { once } from 'node:events';
import { createRuntime } from './app.js';
import { databaseStartupMessage } from './database.js';
import { readConfig } from './config.js';

let runtime;
try {
  const config = readConfig();
  try {
    await mongoose.connect(config.MONGO_URI, { serverSelectionTimeoutMS: config.MONGO_CONNECT_TIMEOUT_MS });
  } catch (error) {
    throw new Error(databaseStartupMessage(error, config.MONGO_URI));
  }
  runtime = createRuntime(config);
  const { server, manager } = runtime;
  await manager.recover();
  server.listen(config.PORT);
  await once(server, 'listening');
  console.log('SyncBeat API listening on port', config.PORT);
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
} catch (error) {
  console.error(error.code === 'EADDRINUSE'
    ? 'The API port is already in use. Check the existing SyncBeat server or choose a different PORT.'
    : error.message);
  await shutdown();
  process.exitCode = 1;
}

async function shutdown() {
  runtime?.manager.stop();
  if (runtime?.server.listening) await runtime.io.close();
  await mongoose.disconnect();
}
