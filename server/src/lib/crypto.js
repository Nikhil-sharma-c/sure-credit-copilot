import crypto from 'node:crypto';
import { config } from '../config.js';

/** AES-256-GCM encryption for PAN and other regulated personal data. */
export const encryptPii = (plainText) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.piiKey, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
};

export const decryptPii = (payload) => {
  const [version, ivB64, tagB64, cipherB64] = String(payload).split(':');
  if (version !== 'v1' || !ivB64 || !tagB64 || !cipherB64) throw new Error('Unsupported PII payload');
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.piiKey, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(cipherB64, 'base64')), decipher.final()]).toString('utf8');
};

/** Show only the first five characters and the final letter: ABCDE****F. */
export const maskPan = (pan) => `${pan.slice(0, 5)}****${pan.slice(-1)}`;

export const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

export const randomId = () => crypto.randomUUID();
