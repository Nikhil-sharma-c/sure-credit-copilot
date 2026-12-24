import jwt from 'jsonwebtoken';
import { config } from '../config.js';

const ISSUER = 'sure-credit-server';

export const signAccessToken = (user) =>
  jwt.sign(
    { sub: String(user._id), role: user.role, ver: user.tokenVersion ?? 0, typ: 'access' },
    config.jwtAccessSecret,
    { expiresIn: config.accessTokenTtl, issuer: ISSUER },
  );

export const signRefreshToken = (user, jti) =>
  jwt.sign({ sub: String(user._id), jti, typ: 'refresh' }, config.jwtRefreshSecret, {
    expiresIn: `${config.refreshTokenDays}d`,
    issuer: ISSUER,
  });

export const verifyAccessToken = (token) => jwt.verify(token, config.jwtAccessSecret, { issuer: ISSUER });

export const verifyRefreshToken = (token) => jwt.verify(token, config.jwtRefreshSecret, { issuer: ISSUER });
