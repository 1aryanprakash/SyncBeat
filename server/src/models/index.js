import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });
const embedded = { _id: false };
const timestamps = { timestamps: true };

const userSchema = new Schema({
  name: { type: String, required: true, maxlength: 60 },
  email: { type: String, unique: true, sparse: true, lowercase: true },
  passwordHash: { type: String, select: false },
  avatar: String,
  role: { type: String, enum: ['USER', 'ADMIN'], default: 'USER' },
  isGuest: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  stats: { minutesListened: { type: Number, default: 0 } },
}, timestamps);
export const User = model('User', userSchema);
export const Session = model('Session', new Schema({
  userId: ref('User', { required: true, index: true }),
  expiresAt: { type: Date, required: true, expires: 0 },
}));

const trackSchema = new Schema({
  title: { type: String, required: true },
  artist: { type: String, required: true },
  album: String,
  genre: { type: String, required: true },
  moods: [String],
  durationMs: { type: Number, required: true, min: 1, max: 86400000 },
  audioUrl: { type: String, required: true, select: false },
  audioPublicId: { type: String, select: false },
  coverPublicId: { type: String, select: false },
  audioCodec: String,
  coverUrl: String,
  source: { type: String, enum: ['JAMENDO', 'FMA', 'PIXABAY', 'OWN'], required: true },
  sourceUrl: String,
  licence: { type: String, required: true },
  licenceUrl: String,
  attribution: { type: String, required: true },
  uploadedBy: ref('User'),
  roomId: ref('Room', { default: null }),
  isActive: { type: Boolean, default: true },
}, timestamps);
trackSchema.index({ roomId: 1, isActive: 1, title: 1 });
export const Track = model('Track', trackSchema);

const member = new Schema({
  userId: ref('User', { required: true }),
  role: { type: String, enum: ['HOST', 'DJ', 'LISTENER'], required: true },
  joinedAt: { type: Date, default: Date.now },
  muted: { type: Boolean, default: false },
}, embedded);
const queueItem = new Schema({
  trackId: ref('Track', { required: true }),
  addedBy: ref('User', { required: true }),
  votes: [ref('User')],
  addedAt: { type: Date, default: Date.now },
});
const playback = new Schema({
  trackId: ref('Track', { default: null }),
  isPlaying: { type: Boolean, default: false },
  positionMs: { type: Number, default: 0 },
  updatedAtServer: { type: Number, default: Date.now },
  version: { type: Number, default: 0 },
  addedBy: ref('User'),
  playId: Schema.Types.ObjectId,
}, embedded);

const roomSchema = new Schema({
  code: { type: String, unique: true, required: true },
  name: { type: String, required: true },
  coverUrl: String,
  hostId: ref('User'),
  visibility: { type: String, enum: ['PUBLIC', 'PRIVATE'], default: 'PUBLIC' },
  status: { type: String, enum: ['ACTIVE', 'CLOSED'], default: 'ACTIVE' },
  settings: {
    whoCanAdd: { type: String, enum: ['EVERYONE', 'DJS', 'HOST'], default: 'EVERYONE' },
    skipThresholdPct: { type: Number, min: 1, max: 100, default: 60 },
  },
  members: [member],
  bans: [ref('User')],
  playback: { type: playback, default: () => ({}) },
  queue: [queueItem],
  queueVersion: { type: Number, default: 0 },
  revision: { type: Number, default: 0 },
  manualOrder: { type: Boolean, default: false },
  skipVotes: [ref('User')],
  emptySince: Date,
}, timestamps);
roomSchema.index({ status: 1, visibility: 1, updatedAt: -1 });
roomSchema.index({ 'members.userId': 1 });
export const Room = model('Room', roomSchema);

const historySchema = new Schema({
  roomId: ref('Room', { required: true }),
  trackId: ref('Track', { required: true }),
  addedBy: ref('User'),
  startedAt: { type: Date, required: true },
  endedAt: Date,
  skipped: Boolean,
});
historySchema.index({ roomId: 1, startedAt: -1 });
export const RoomHistory = model('RoomHistory', historySchema);

const messageSchema = new Schema({
  roomId: ref('Room', { required: true }),
  userId: ref('User', { required: true }),
  text: { type: String, required: true, maxlength: 500 },
  at: { type: Date, default: Date.now, expires: 604800 },
});
messageSchema.index({ roomId: 1, at: -1 });
export const Message = model('Message', messageSchema);

const visitSchema = new Schema({
  roomId: ref('Room', { required: true }),
  userId: ref('User', { required: true }),
  joinedAt: { type: Date, default: Date.now },
});
visitSchema.index({ userId: 1, roomId: 1 }, { unique: true });
export const Visit = model('Visit', visitSchema);

const listeningSchema = new Schema({
  userId: ref('User', { required: true }),
  trackId: ref('Track', { required: true }),
  roomId: ref('Room', { required: true }),
  playId: { type: Schema.Types.ObjectId, required: true },
  milliseconds: { type: Number, default: 0 },
  heardAt: Date,
});
listeningSchema.index({ userId: 1, playId: 1 }, { unique: true });
listeningSchema.index({ userId: 1, heardAt: -1 });
export const Listening = model('Listening', listeningSchema);
