import { connectDatabase, createIndexes } from '../backend/db.js';
import { config } from '../backend/config.js';
import { hashPassword } from '../backend/lib/security.js';
import { readLocalPassword } from '../backend/privacy/local-accounts.js';

// Prepara una cuenta del equipo desde la terminal del proyecto.
if (config.production) throw new Error('La preparación de cuentas demo solo funciona en desarrollo.');
const { db, client } = await connectDatabase();
try {
  await createIndexes(db);
  let created=0;
  for (const [role, name] of [['administrator', 'Administrador local'], ['cashier', 'Cajero virtual local']]) {
    const email = `${role}@sandwichdv.local`;
    const existing = await db.collection('users').findOne({ email });
    if (existing) continue;
    let password = await readLocalPassword(name);
    const user = { email, name, passwordHash: await hashPassword(password), role, active: true, emailVerified: true, activationStatus: 'ready', createdAt: new Date(), updatedAt: new Date(), developmentAccount: true };
    password='';
    const { insertedId } = await db.collection('users').insertOne(user);
    if (role === 'cashier') await db.collection('cashRegisters').insertOne({ name: 'Caja web local', cashierId: insertedId, active: true });
    created++;
  }
  console.log(JSON.stringify({created,passwordsWrittenToFiles:false}));
} finally { await client.close(); }
