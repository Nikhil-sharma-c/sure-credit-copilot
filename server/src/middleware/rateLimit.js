import rateLimit from 'express-rate-limit';
import { config } from '../config.js';

const limiter = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => config.env === 'test',
    handler: (_req, res) => {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message } });
    },
  });

export const apiLimiter = limiter(60_000, 300, 'Too many requests. Slow down for a minute.');
export const authLimiter = limiter(15 * 60_000, 40, 'Too many sign-in attempts. Wait 15 minutes and try again.');
export const chatLimiter = limiter(60_000, 15, 'Too many chat messages. Wait a minute and try again.');
export const eventLimiter = limiter(60_000, 90, 'Too many activity events.');
