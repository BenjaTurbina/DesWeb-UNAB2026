import { connectDatabase, createIndexes } from './db.js';
import { createApp } from './app.js';
import { config } from './config.js';

try {
  const connection = await connectDatabase();
  await createIndexes(connection.db);
  const server = createApp(connection).listen(config.port, config.host, () => console.log(`SandwichDV: ${config.origin}/Pedir.html · MongoDB: ${config.database}`));
  async function stop() { server.close(); await connection.client.close(); process.exit(0); }
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
} catch (error) {
  console.error(`No se pudo iniciar el backend (${error.name}). Comprueba MongoDB y .env. Ejecuta npm run mongodb:start.`);
  process.exitCode = 1;
}
