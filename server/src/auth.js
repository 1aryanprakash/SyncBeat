import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import mongoose from 'mongoose';
import { User, Session } from './models/index.js';
import { fail, ok, errorPayload, id } from './http.js';

const email = z.email().trim().toLowerCase();
const password = z.string().min(8).max(72).refine((value) => Buffer.byteLength(value) <= 72, 'Use a password of at most 72 bytes');
const name = z.string().trim().min(2).max(60);
const bcryptRounds = 12;
const dummyHash = await bcrypt.hash('syncbeat-placeholder', bcryptRounds);

export function publicUser(user) {
  return { _id: user._id, name: user.name, avatar: user.avatar, role: user.role, isGuest: user.isGuest };
}

export function createAuth(config) {
  const router = Router();
  let onLogout = () => {};
  const jwtOptions = { issuer: 'syncbeat', audience: 'syncbeat-session' };
  router.use(rateLimit({
    windowMs: 15 * 60_000,
    limit: 40,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Try again later', details: [] } });
    },
  }));

  async function authenticate(token) {
    let claims;
    try {
      claims = jwt.verify(token, config.JWT_SECRET, { ...jwtOptions, algorithms: ['HS256'] });
    } catch {
      fail(401, 'UNAUTHENTICATED', 'Please sign in again');
    }
    return authenticateSession(claims.jti, claims.sub);
  }

  async function authenticateSession(sessionId, userId) {
    if (!id.safeParse(sessionId).success || !id.safeParse(userId).success) {
      fail(401, 'UNAUTHENTICATED', 'Please sign in again');
    }
    if (mongoose.connection.readyState !== 1) fail(503, 'DATABASE_UNAVAILABLE', 'Database unavailable. Please try again shortly.');
    const session = await Session.findOne({ _id: sessionId, userId, expiresAt: { $gt: new Date() } }).lean();
    const user = session && await User.findById(session.userId).lean();
    if (!user || user.disabled) fail(401, 'UNAUTHENTICATED', 'Please sign in again');
    return { user, session };
  }

  async function requireAuth(req, _res, next) {
    const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    Object.assign(req, await authenticate(token));
    next();
  }

  async function issue(user) {
    const session = new Session({ userId: user._id });
    const token = jwt.sign({}, config.JWT_SECRET, {
      ...jwtOptions, subject: String(user._id), jwtid: String(session._id), expiresIn: config.JWT_EXPIRES_IN,
    });
    session.expiresAt = new Date(jwt.decode(token).exp * 1000);
    await session.save();
    return { token, user: publicUser(user) };
  }

  router.post('/register', async (req, res) => {
    const input = z.object({ name, email, password }).parse(req.body);
    const user = await User.create({ name: input.name, email: input.email, passwordHash: await bcrypt.hash(input.password, bcryptRounds) });
    ok(res, await issue(user), 201);
  });
  router.post('/login', async (req, res) => {
    const input = z.object({ email, password }).parse(req.body);
    const user = await User.findOne({ email: input.email }).select('+passwordHash');
    const matches = await bcrypt.compare(input.password, user?.passwordHash || dummyHash);
    if (!matches || !user || user.disabled) fail(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    ok(res, await issue(user));
  });
  router.get('/me', requireAuth, (req, res) => ok(res, publicUser(req.user)));
  router.post('/logout', requireAuth, async (req, res) => {
    await Session.deleteOne({ _id: req.session._id });
    onLogout(String(req.session._id));
    ok(res, {});
  });

  return {
    router, authenticate, authenticateSession, requireAuth,
    onLogout: (handler) => { onLogout = handler; },
    issueGuest: async (value) => issue(await User.create({ name: name.parse(value), isGuest: true })),
  };
}

export function requireAdmin(req, _res, next) {
  if (req.user.role !== 'ADMIN') return next(Object.assign(new Error('Administrator access required'), { status: 403 }));
  next();
}

export function socketAuthError(error) {
  const result = errorPayload(error);
  return Object.assign(new Error(result.error.message), { data: result.error });
}
