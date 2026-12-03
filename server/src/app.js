import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';

export function createApp(config) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: config.origins, credentials: true }));
  app.use(express.json({ limit: '32kb' }));
  app.get('/api/v1/health', (_req, res) => {
    const ready = mongoose.connection.readyState === 1;
    res.status(ready ? 200 : 503).json(ready
      ? { success: true, data: { database: 'connected' }, message: 'Success' }
      : { success: false, error: { code: 'DATABASE_UNAVAILABLE', message: 'Database unavailable', details: [] } });
  });
  return app;
}
