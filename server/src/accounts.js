import { Router } from 'express';
import { z } from 'zod';
import { Listening, Room, Session, Track, User, Visit } from './models/index.js';
import { requireAdmin, publicUser } from './auth.js';
import { code, escapeRegex, fail, id, ok, pageInput, paginate } from './http.js';
import { licenceInput } from './library.js';
import { same } from './rooms.js';

export function accountRoutes(auth, manager) {
  const router = Router();
  router.get('/users/me/stats', auth.requireAuth, async (req, res) => {
    const userId = req.user._id;
    const [total, recent, topTracks, rooms, roomCount] = await Promise.all([
      Listening.aggregate([{ $match: { userId } }, { $group: { _id: null, total: { $sum: '$milliseconds' } } }]),
      Listening.find({ userId }).sort('-heardAt').limit(20).populate('trackId', 'title artist coverUrl').lean(),
      Listening.aggregate([{ $match: { userId, milliseconds: { $gt: 0 } } },
        { $group: { _id: '$trackId', milliseconds: { $sum: '$milliseconds' } } },
        { $sort: { milliseconds: -1 } }, { $limit: 10 }]),
      Visit.find({ userId }).sort('-joinedAt').limit(20).populate('roomId', 'name code status coverUrl').lean(),
      Visit.countDocuments({ userId }),
    ]);
    const tracks = await Track.find({ _id: { $in: topTracks.map((entry) => entry._id) } }).select('title artist coverUrl').lean();
    ok(res, {
      user: publicUser(req.user),
      minutesListened: (total[0]?.total || 0) / 60000,
      roomCount, recent, rooms, topTracks: topTracks.map((entry) => ({ ...entry, trackId: tracks.find((track) => same(entry._id, track._id)) })),
    });
  });
  router.use('/admin', auth.requireAuth, requireAdmin);
  router.get('/admin/stats', async (_req, res) => {
    const [users, tracks, activeRooms] = await Promise.all([
      User.countDocuments({ disabled: false }), Track.countDocuments({ isActive: true }), Room.countDocuments({ status: 'ACTIVE' }),
    ]);
    ok(res, { users, tracks, activeRooms });
  });
  router.get('/admin/users', async (req, res) => {
    const page = pageInput.parse(req.query);
    ok(res, await paginate(User, { name: { $regex: escapeRegex(page.search), $options: 'i' } }, page, 'name email role disabled isGuest createdAt'));
  });
  router.patch('/admin/users/:id', async (req, res) => {
    const userId = id.parse(req.params.id);
    if (same(req.user._id, userId)) fail(400, 'INVALID_TARGET', 'You cannot disable your own account');
    const input = z.object({ disabled: z.boolean() }).parse(req.body);
    const user = await User.findByIdAndUpdate(userId, input, { new: true });
    if (!user) fail(404, 'USER_NOT_FOUND', 'User not found');
    if (input.disabled) {
      await Session.deleteMany({ userId });
      await manager.revokeUser(userId);
    }
    ok(res, { ...publicUser(user), disabled: user.disabled });
  });
  router.get('/admin/rooms', async (req, res) => {
    const page = pageInput.parse(req.query);
    ok(res, await paginate(Room, { name: { $regex: escapeRegex(page.search), $options: 'i' } }, page, 'code name visibility status createdAt'));
  });
  router.delete('/admin/rooms/:code', async (req, res) => {
    await manager.mutate(code.parse(req.params.code), manager.close);
    ok(res, {});
  });
  router.get('/admin/tracks', async (req, res) => {
    const page = pageInput.parse(req.query);
    ok(res, await paginate(Track, { roomId: null, title: { $regex: escapeRegex(page.search), $options: 'i' } }, page));
  });
  router.patch('/admin/tracks/:id', async (req, res) => {
    const trackId = id.parse(req.params.id);
    const current = await Track.findOne({ _id: trackId, roomId: null });
    if (!current) fail(404, 'TRACK_NOT_FOUND', 'Track not found');
    const input = z.object({
      isActive: z.boolean().optional(), licence: z.string().optional(),
      licenceUrl: z.string().optional(), attribution: z.string().optional(),
    }).parse(req.body);
    const rights = licenceInput.parse({ ...current.toObject(), ...input });
    current.set({ ...rights, isActive: input.isActive ?? current.isActive });
    await current.save();
    ok(res, current);
  });
  router.delete('/admin/tracks/:id', async (req, res) => {
    const trackId = id.parse(req.params.id);
    const result = await Track.updateOne({ _id: trackId, roomId: null }, { isActive: false });
    if (!result.matchedCount) fail(404, 'TRACK_NOT_FOUND', 'Track not found');
    ok(res, {});
  });
  return router;
}
