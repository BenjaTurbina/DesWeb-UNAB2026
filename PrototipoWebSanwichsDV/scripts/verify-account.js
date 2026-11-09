// Permite verificar una solicitud de cliente desde la terminal del entorno local.
import { connectDatabase } from '../backend/db.js';
import { verifyLocalClient } from '../backend/privacy/local-accounts.js';

const args=process.argv.slice(2);
if(args.length!==2 || args[0]!=='--email') throw new Error('Uso: npm run account:verify -- --email CORREO');
const ctx=await connectDatabase();
try {console.log(JSON.stringify(await verifyLocalClient(ctx,args[1])));} finally {await ctx.client.close();}
