import mongoose from 'mongoose';
import { User } from '../src/models/index.js';
import { readConfig } from '../src/config.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) throw new Error('Usage: npm run admin -- email@example.com');
const config = readConfig();
await mongoose.connect(config.MONGO_URI);
try {
  const result = await User.updateOne({ email, disabled: false, isGuest: false }, { role: 'ADMIN' });
  if (!result.matchedCount) throw new Error('Register this account before promoting it');
  console.log('Administrator account enabled.');
} finally {
  await mongoose.disconnect();
}
