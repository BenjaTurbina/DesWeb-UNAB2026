// Cambia desde la terminal la contraseña de una cuenta local de prueba.
import { connectDatabase } from '../backend/db.js';
import { readLocalPassword,resetLocalDevelopmentPassword } from '../backend/privacy/local-accounts.js';

const args=process.argv.slice(2);
if(args.length!==2 || args[0]!=='--email') throw new Error('Uso: npm run account:password -- --email CORREO');
const ctx=await connectDatabase();
try {let password=await readLocalPassword('tu cuenta local de prueba');const result=await resetLocalDevelopmentPassword(ctx,args[1],password);password='';console.log(JSON.stringify(result));} finally {await ctx.client.close();}
