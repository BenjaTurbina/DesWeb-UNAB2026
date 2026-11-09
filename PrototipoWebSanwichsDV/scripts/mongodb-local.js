import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MongoClient } from 'mongodb';
import { randomBytes } from 'node:crypto';
import { root } from '../backend/config.js';

// Prepara la instancia de MongoDB que usa este proyecto.
const local = path.join(root, '.local');
await fs.mkdir(path.join(local, 'mongodb'), { recursive: true });
const uri = 'mongodb://127.0.0.1:27018/?directConnection=true';
// Comprueba si la instancia local de MongoDB responde antes de iniciarla.
async function probe() {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 700 });
  try { await client.connect(); return await client.db('admin').command({ hello: 1 }); }
  catch { return null; } finally { await client.close(); }
}
let hello = await probe();
if (hello) {
  if (hello.setName !== 'sandwichdv') throw new Error('El puerto 27018 está ocupado por otra instancia. No se modificará.');
} else {
  const binary = process.env.MONGOD_PATH || 'C:\\Program Files\\MongoDB\\Server\\6.0\\bin\\mongod.exe';
  await fs.access(binary);
  const child = spawn(binary, ['--dbpath', path.join(local, 'mongodb'), '--logpath', path.join(local, 'mongodb.log'), '--logappend', '--bind_ip', '127.0.0.1', '--port', '27018', '--replSet', 'sandwichdv'], { detached: true, stdio: 'ignore', windowsHide: true });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  await fs.writeFile(path.join(local, 'mongodb.pid'), String(child.pid)); child.unref();
  for (let n = 0; n < 40 && !hello; n++) { await new Promise(resolve => setTimeout(resolve, 500)); hello = await probe(); }
  if (!hello) throw new Error('MongoDB no respondió. Revisa .local/mongodb.log.');
  if (!hello.setName) {
    const client = await new MongoClient(uri).connect();
    try { await client.db('admin').command({ replSetInitiate: { _id: 'sandwichdv', members: [{ _id: 0, host: '127.0.0.1:27018' }] } }); }
    finally { await client.close(); }
  }
}
// Espera a que MongoDB esté preparado para guardar datos y usar transacciones.
for (let n = 0; n < 40; n++) {
  hello = await probe();
  if (hello?.isWritablePrimary) break;
  await new Promise(resolve => setTimeout(resolve, 500));
}
if (!hello?.isWritablePrimary) throw new Error('El replica set todavía no tiene primario.');
try { await fs.access(path.join(root, '.env')); }
catch {
  let env = await fs.readFile(path.join(root, '.env.example'), 'utf8');
  for (const name of ['EMAIL_SERVICE_TOKEN', 'PAYMENT_SERVICE_TOKEN', 'RECEIPT_SERVICE_TOKEN', 'INTEGRATION_ENCRYPTION_KEY']) env = env.replace(`${name}=`, `${name}=${randomBytes(32).toString('hex')}`);
  await fs.writeFile(path.join(root, '.env'), env, { mode: 0o600, flag: 'wx' });
}
console.log('MongoDB del proyecto disponible en 127.0.0.1:27018 (replica set sandwichdv). Configuración local lista.');
