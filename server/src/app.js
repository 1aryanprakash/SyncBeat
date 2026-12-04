import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { createServer } from 'node:http';
import { createAuth } from './auth.js';
import { roomRoutes } from './rooms.js';
import { libraryRoutes } from './library.js';
import { accountRoutes } from './accounts.js';
import { attachRealtime } from './realtime.js';
import { fail, handleError } from './http.js';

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
  app.use('/api/v1', (_req, _res, next) => {
    if (mongoose.connection.readyState !== 1) {
      fail(503, 'DATABASE_UNAVAILABLE', 'Database unavailable. Please try again shortly.');
    }
    next();
  });
  return app;
}

export function createRuntime(config) {
  const app = createApp(config);
  const server = createServer(app);
  const auth = createAuth(config);
  const { io, manager } = attachRealtime(server, config, auth);
  app.use('/api/v1/auth', auth.router);
  auth.onLogout(manager.revokeSession);
  app.use('/api/v1/rooms', roomRoutes(auth, manager));
  app.use('/api/v1', libraryRoutes(config, auth));
  app.use('/api/v1', accountRoutes(auth, manager));
  app.use((_req, _res) => fail(404, 'NOT_FOUND', 'Endpoint not found'));
  app.use(handleError);
  return { app, server, io, manager };
}
