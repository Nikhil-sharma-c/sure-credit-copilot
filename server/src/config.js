import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../.env') });

const required = (name, fallback) => {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const piiKeyRaw = required('PII_ENCRYPTION_KEY').trim();
let piiKey;
if (/^[0-9a-fA-F]{64}$/.test(piiKeyRaw)) {
  piiKey = Buffer.from(piiKeyRaw, 'hex');
} else {
  // Hosting platforms generate secrets in their own format. Accept a 32-byte
  // base64 value as-is; hash anything else (any length) to 32 bytes.
  piiKey = Buffer.from(piiKeyRaw, 'base64');
  if (piiKey.length !== 32) {
    piiKey = crypto.createHash('sha256').update(piiKeyRaw, 'utf8').digest();
  }
}

const clientOrigins = (process.env.CLIENT_ORIGINS ?? 'http://127.0.0.1:5173,http://localhost:5173')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
if (process.env.RENDER_EXTERNAL_URL && !clientOrigins.includes(process.env.RENDER_EXTERNAL_URL)) {
  clientOrigins.push(process.env.RENDER_EXTERNAL_URL);
}

const portValue = Number(process.env.PORT);

// Express accepts true/false, a hop count, or a list of proxy addresses.
const parseTrustProxy = (raw) => {
  const value = raw ?? 'loopback';
  if (value === 'true') return true;
  if (value === 'false') return false;
  return /^\d+$/.test(value) ? Number(value) : value;
};

export const config = {
  env: process.env.NODE_ENV || 'development',
  host: process.env.HOST || '127.0.0.1',
  port: Number.isFinite(portValue) && portValue > 0 ? portValue : 4000,
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  clientOrigins,
  mongoUri: required('MONGODB_URI'),
  jwtAccessSecret: required('JWT_ACCESS_SECRET'),
  jwtRefreshSecret: required('JWT_REFRESH_SECRET'),
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL ?? '15m',
  refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 7),
  piiKey,
  chatbotUrl: (process.env.CHATBOT_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, ''),
  chatbotInternalKey: required('CHATBOT_INTERNAL_KEY'),
  chatDailyLimit: Number(process.env.CHAT_DAILY_LIMIT ?? 40),
  adminChatDailyLimit: Number(process.env.ADMIN_CHAT_DAILY_LIMIT ?? 300),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  seedPassword: process.env.SEED_PASSWORD ?? 'SureDemo#2026',
  aiInputUsdPerMillion: Number(process.env.AI_INPUT_USD_PER_MTOK ?? 0.3),
  aiOutputUsdPerMillion: Number(process.env.AI_OUTPUT_USD_PER_MTOK ?? 2.5),
  maxFailedLogins: 5,
  lockMinutes: 15,
};

export const REFRESH_COOKIE = 'sure_refresh';
