import fs from 'node:fs/promises';
import path from 'node:path';
import { config, root } from '../backend/config.js';
import { systems } from '../backend/systems/registry.js';
import { createTransport } from '../backend/systems/transport.js';

const keys = JSON.parse(await fs.readFile(path.join(root, '.local', 'systems-secrets.json'), 'utf8'));
const base = Number(process.env.SYSTEM_PORT_BASE || 3100);
const urls = Object.fromEntries(Object.keys(systems).map((name, index) => [name, `http://127.0.0.1:${base + index + 1}`]));
const transport = createTransport({ actor: 'entry', keys, urls });
for (const name of Object.keys(systems)) {
  try { const response = await transport.request(name, '/internal/health', { method: 'GET', raw: true }); console.log(JSON.stringify(await response.json())); }
  catch (error) { console.log(JSON.stringify({ name, status: 'unavailable', code: error.code })); process.exitCode = 1; }
}
console.log(`Entrada pública: ${config.origin}`);
