import { connectDatabase, createIndexes } from './db.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { createPublicServer } from './integration/private-http.js';
import { initializeReporting } from './reporting/projections.js';

try {
  // Conecta MongoDB y prepara los datos necesarios antes de aceptar solicitudes.
  const connection = await connectDatabase(undefined,undefined,{migrate:true});
  await createIndexes(connection.db);
  await initializeReporting(connection.db, connection.client);
  const server = await createPublicServer(createApp(connection),{origin:config.origin,host:config.host});
  server.listen(config.port,config.host,()=>console.log(`SandwichDV: ${config.origin}/Pedir.html · MongoDB: ${config.database}`));
  async function stop() { server.close(); await connection.client.close(); process.exit(0); }
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
} catch (error) {
  console.error(`No se pudo iniciar el backend (${error.name}). Comprueba MongoDB y .env. Ejecuta npm run mongodb:start.`);
  process.exitCode = 1;
}
