import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ensure } from './errors.js';

function key() {
  const value = process.env.INTEGRATION_ENCRYPTION_KEY || '';
  ensure(/^[a-f0-9]{64}$/i.test(value), 503, 'INTEGRATION_NOT_CONFIGURED', 'Falta configurar la clave local de integraciones.');
  return Buffer.from(value, 'hex');
}
// Cifra las referencias privadas de las integraciones antes de guardarlas.
export function encrypt(value) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(v => v.toString('base64')).join('.');
}
export function decrypt(value) {
  const [iv, tag, data] = value.split('.').map(v => Buffer.from(v, 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', key(), iv); cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8');
}
