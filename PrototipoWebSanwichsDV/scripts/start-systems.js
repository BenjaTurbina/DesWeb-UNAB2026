// Inicia los procesos del proyecto y muestra el enlace cuando están preparados.
import { startCluster } from '../backend/systems/cluster.js';
import { config } from '../backend/config.js';

let cluster;
try { cluster = await startCluster({ onStop: () => process.exit(0) }); console.log(`SadwichDV Listo, se encuentra en el siguiente enlace: ${config.origin}/Pedir.html`); }
catch (error) { console.error(error.message); process.exitCode = 1; }
if (cluster) {
  let stopping = false;
  const stop = async () => { if (stopping) return; stopping = true; await cluster.stop(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  process.on('message', message => { if (message === 'shutdown') stop(); });
}
