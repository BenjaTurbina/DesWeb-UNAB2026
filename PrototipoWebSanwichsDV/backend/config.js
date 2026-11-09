import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Reúne la configuración del servidor y usa valores locales cuando no hay variables definidas.
export const config = {
  production: process.env.NODE_ENV === 'production',
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 3000),
  origin: process.env.APP_ORIGIN || 'http://127.0.0.1:3000',
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/?replicaSet=sandwichdv',
  database: process.env.MONGODB_DATABASE || 'sandwichdv'
};
if (config.production && !config.origin.startsWith('https://')) throw new Error('APP_ORIGIN debe usar HTTPS en producción.');
