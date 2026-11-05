import fs from 'node:fs/promises';
import path from 'node:path';
import { config, root } from '../config.js';
import { connectDatabase, createIndexes } from '../db.js';
import { createStorage } from './storage.js';
import { createPrivateSystem } from './runtime.js';
import { createForwarder } from './proxy.js';
import { createApp } from '../app.js';
import { systems } from './registry.js';
import { fileURLToPath } from 'node:url';

export async function runSystem({ name = process.argv[2], adapters, cards } = {}) {
  if (!['storage','entry',...Object.keys(systems)].includes(name)) throw new Error('Sistema privado desconocido.');
  const base = Number(process.env.SYSTEM_PORT_BASE || 3100);
  const keys = JSON.parse(await fs.readFile(path.join(root, '.local', 'systems-secrets.json'), 'utf8'));
  const urls = Object.fromEntries([...Object.keys(systems), 'storage'].map((key, index) => [key, `http://127.0.0.1:${base + index + 1}`]));
  let app, close = async () => {}, connection;
  if (name === 'storage') {
    connection = await connectDatabase(); await createIndexes(connection.db);
    const storage = createStorage({ ...connection, keys }); app = storage.app;
    close = async () => { await storage.close(); await connection.client.close(); };
  } else if (name === 'entry') app = createApp({ forward: createForwarder({ keys, urls }) });
  else {
    const system = createPrivateSystem({ name, keys, urls, adapters, cards }); app = system.app; close = async () => system.close();
  }
  const port = name === 'entry' ? config.port : base + [...Object.keys(systems), 'storage'].indexOf(name) + 1;
  const server = app.listen(port, '127.0.0.1', () => process.send?.({ type: 'ready', name, port, pid: process.pid }));
  let stopping = false;
  async function stop(code = 0) {
    if (stopping) return; stopping = true;
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await close(); process.exit(code);
  }
  server.on('error', error => { process.send?.({ type: 'failed', name, code: error.code }); stop(1); });
  process.on('message', message => { if (message === 'shutdown') stop(); });
  process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop()); process.on('disconnect', () => stop());
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runSystem();
