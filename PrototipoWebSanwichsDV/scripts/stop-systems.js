import fs from 'node:fs/promises';
import path from 'node:path';
import { root, config } from '../backend/config.js';

// Pide al supervisor del proyecto que cierre los procesos de esta ejecución.
const manifest = path.join(root, '.local', `systems-runtime-${config.port}.json`);
try {
  const runtime = JSON.parse(await fs.readFile(manifest, 'utf8'));
  if (!/^[a-f\d-]{36}$/i.test(runtime.instanceId)) throw new Error('INVALID_MANIFEST');
  await fs.writeFile(manifest + '.stop', JSON.stringify({ instanceId: runtime.instanceId }), { mode: 0o600 });
  const deadline = Date.now() + 60000;
  let stopped = false;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 250));
    try {
      const current = JSON.parse(await fs.readFile(manifest, 'utf8'));
      if (current.instanceId !== runtime.instanceId) { stopped = true; break; }
    } catch (error) { if (error.code === 'ENOENT') { stopped = true; break; } throw error; }
  }
  if (!stopped) throw new Error('STOP_TIMEOUT');
  console.log('Servicios detenidos. Los datos de MongoDB se conservan.');
} catch (error) {
  console.error(error.code === 'ENOENT' ? 'No hay un supervisor registrado para este puerto.' : 'No se confirmó el cierre. Revisa el supervisor local.');
  process.exitCode = 1;
}
