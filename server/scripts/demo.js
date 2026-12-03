import { randomBytes, randomInt } from 'node:crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { readConfig } from '../src/config.js';
import { Room, User, Visit } from '../src/models/index.js';

const config = readConfig();
if (config.NODE_ENV === 'production' || !/^mongodb:\/\/(localhost|127\.0\.0\.1)(:\d+)?([/?]|$)/.test(config.MONGO_URI)) {
  throw new Error('Demo accounts require a local MongoDB connection with development settings');
}
const accounts = [
  { name: 'Demo Host', email: 'host@syncbeat.test', role: 'USER', roomRole: 'HOST' },
  { name: 'Demo DJ', email: 'dj@syncbeat.test', role: 'USER', roomRole: 'DJ' },
  { name: 'Demo Listener', email: 'listener@syncbeat.test', role: 'USER', roomRole: 'LISTENER' },
  { name: 'Demo Admin', email: 'admin@syncbeat.test', role: 'ADMIN' },
];
const password = randomBytes(15).toString('base64url');
const passwordHash = await bcrypt.hash(password, 12);
await mongoose.connect(config.MONGO_URI);
try {
  await User.init();
  if (await User.exists({ email: { $in: accounts.map((account) => account.email) } })) {
    throw new Error('Demo accounts already exist. Use the credentials from the original run or choose a separate local database.');
  }
  const users = await User.insertMany(accounts.map(({ name, email, role }) => ({ name, email, role, passwordHash })));
  const room = await Room.create({
    code: randomInt(36 ** 8).toString(36).padStart(8, '0').toUpperCase(),
    name: 'SyncBeat demo',
    visibility: 'PRIVATE',
    hostId: users[0]._id,
    members: accounts.flatMap((account, index) => account.roomRole ? [{ userId: users[index]._id, role: account.roomRole }] : []),
    emptySince: new Date(),
  });
  await Visit.insertMany(users.slice(0, 3).map((user) => ({ roomId: room._id, userId: user._id })));
  console.log('Demo room code:', room.code);
  console.log('Local demo password for the four accounts:', password);
} finally {
  await mongoose.disconnect();
}
