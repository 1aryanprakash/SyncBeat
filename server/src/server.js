import mongoose from 'mongoose';
import { createRuntime } from './app.js';
import { readConfig } from './config.js';

try {
  const config = readConfig();
  await mongoose.connect(config.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  const { server, io, manager } = createRuntime(config);
  await manager.recover();
  server.listen(config.PORT, () => console.log('SyncBeat API listening on port', config.PORT));
  const shutdown = () => {
    manager.stop();
    void io.close(() => void mongoose.disconnect());
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  console.error(error.message);
  await mongoose.disconnect();
  process.exitCode = 1;
}
