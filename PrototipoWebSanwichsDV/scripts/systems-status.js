// Consulta el estado de los servicios internos y muestra cuáles están disponibles.
import { config } from '../backend/config.js';
import { privateSystemNames,systemUrls } from '../backend/systems/registry.js';
import { createTransport } from '../backend/systems/transport.js';

const keys = {};
const base = Number(process.env.SYSTEM_PORT_BASE || 3100);
const urls = systemUrls(base);
const transport = createTransport({ actor: 'entry', keys, urls });
for (const name of privateSystemNames) {
  try { const response = await transport.request(name, '/internal/health', { method: 'GET', raw: true }); if(!response.ok) throw Object.assign(new Error(),{code:'HEALTH_CHECK_FAILED'}); console.log(JSON.stringify(await response.json())); }
  catch (error) { console.log(JSON.stringify({ name, status: 'unavailable', code: error.code })); process.exitCode = 1; }
}
console.log(`Entrada pública: ${config.origin}`);
