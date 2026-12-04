import { config as loadEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

loadEnv({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  MONGO_URI: z.string().regex(/^mongodb(\+srv)?:\/\//),
  MONGO_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().regex(/^\d+[smhd]$/).default('1d'),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  CLOUDINARY_URL: z.string().optional(),
  JAMENDO_CLIENT_ID: z.string().optional(),
  STREAM_URL_TTL_SEC: z.coerce.number().int().min(60).max(86400).default(3600),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export function readConfig(environment = process.env) {
  const result = envSchema.safeParse(environment);
  if (!result.success) throw new Error('Invalid configuration: ' + result.error.issues.map((issue) => issue.path.join('.')).join(', '));
  const config = result.data;
  config.origins = config.CLIENT_URL.split(',').map((url) => new URL(url.trim()).origin);
  return config;
}
