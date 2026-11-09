import path from 'node:path';
import { config } from '../config.js';
import { connectDatabase, createIndexes } from '../db.js';
import { createStorage } from './storage.js';
import { createPrivateSystem } from './runtime.js';
import { createForwarder } from './proxy.js';
import { createApp } from '../app.js';
import { systems,privateSystemNames,systemUrls } from './registry.js';
import { createPrivateGraphQLGateway } from '../gateway/graphql-gateway.js';
import { fileURLToPath } from 'node:url';
import { createGrpcServer } from '../integration/grpc.js';
import { createPrivateHttpsServer,createPublicServer,closePrivateConnections } from '../integration/private-http.js';
import { initializeReporting } from '../reporting/projections.js';

export async function runSystem({ name = process.argv[2], adapters, cards,rateLimits=true } = {}) {
  if (!['entry',...privateSystemNames].includes(name)) throw new Error('Sistema privado desconocido.');
  process.env.SANDWICH_SYSTEM_NAME=name;
  const base = Number(process.env.SYSTEM_PORT_BASE || 3100);
  const keys = {};
  const urls = systemUrls(base);
  let app, close = async () => {}, connection;
  // Prepara el proceso según su función: persistencia, entrada pública, GraphQL o servicio privado.
  if (name === 'storage') {
    connection = await connectDatabase(undefined,undefined,{migrate:true}); await createIndexes(connection.db);
    await initializeReporting(connection.db, connection.client);
    const storage = createStorage({ ...connection, keys }); app = storage.app;
    close = async () => { await storage.close(); await connection.client.close(); };
  } else if (name === 'entry') app = createApp({ forward: createForwarder({ keys, urls }),rateLimits });
  else if (name === 'graphql') { const graphql=createPrivateGraphQLGateway({keys,urls}); app=graphql.app; close=graphql.close; }
  else {
    const system = createPrivateSystem({ name, keys, urls, adapters, cards }); app = system.app;
    const grpc=await createGrpcServer({name,db:system.db,base});
    close = async () => { await grpc?.close(); system.close(); };
  }
  const port = name === 'entry' ? config.port : base + privateSystemNames.indexOf(name) + 1;
  const server=name==='entry'?await createPublicServer(app,{origin:config.origin,host:config.host}):await createPrivateHttpsServer(name,app);
  server.listen(port,name==='entry'?config.host:'127.0.0.1',()=>process.send?.({type:'ready',name,port,pid:process.pid}));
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
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) try {await runSystem();} catch(error) {process.send?.({type:'failed',name:process.argv[2],code:typeof error.code==='string' && /^[A-Z_]+$/.test(error.code)?error.code:'SYSTEM_START_FAILED'});closePrivateConnections();process.exitCode=1;}
