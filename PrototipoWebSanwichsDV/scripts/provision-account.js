import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { connectDatabase, createIndexes } from '../backend/db.js';
import { config, root } from '../backend/config.js';
import { hashPassword } from '../backend/lib/security.js';

// Herramienta local de preparación. No es una ruta pública de activación.
if (config.production) throw new Error('La preparación de cuentas demo solo funciona en desarrollo.');
const { db, client } = await connectDatabase();
try {
  await createIndexes(db);
  const records = [];
  for (const [role, name] of [['administrator', 'Administrador local'], ['cashier', 'Cajero virtual local']]) {
    const email = `${role}@sandwichdv.local`;
    const existing = await db.collection('users').findOne({ email });
    if (existing) continue;
    const password = randomBytes(18).toString('base64url');
    const user = { email, name, passwordHash: await hashPassword(password), role, active: true, emailVerified: true, activationStatus: 'ready', createdAt: new Date(), updatedAt: new Date(), developmentAccount: true };
    const { insertedId } = await db.collection('users').insertOne(user);
    if (role === 'cashier') await db.collection('cashRegisters').insertOne({ name: 'Caja web local', cashierId: insertedId, active: true });
    records.push(`${name}\nCorreo: ${email}\nContraseña: ${password}\n`);
  }
  await fs.mkdir(path.join(root, '.local'), { recursive: true });
  if (records.length) await fs.appendFile(path.join(root, '.local', 'acceso-local.txt'), `Cuentas exclusivamente locales; no son correos verificados por proveedor.\n\n${records.join('\n')}`, { mode: 0o600 });
  console.log('Preparación terminada. Consulta .local/acceso-local.txt para el acceso local.');
} finally { await client.close(); }
