import mongoose from 'mongoose';
import { createApp } from './app.js';
import { readConfig } from './config.js';

try {
  const config = readConfig();
  await mongoose.connect(config.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  const server = createApp(config).listen(config.PORT, () => console.log('SyncBeat API listening on port', config.PORT));
  const shutdown = () => server.close(() => void mongoose.disconnect());
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
