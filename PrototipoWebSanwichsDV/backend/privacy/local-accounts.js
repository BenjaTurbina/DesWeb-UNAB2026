// Agrupa las herramientas de terminal para preparar y recuperar cuentas de prueba.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { config } from '../config.js';
import { parse,email,password } from '../lib/validation.js';
import { ensure } from '../lib/errors.js';
import { transaction } from '../db.js';
import { hashPassword } from '../lib/security.js';

// Pide la contraseña dos veces sin mostrarla en la terminal.
export async function readLocalPassword(label) {
  ensure(process.stdin.isTTY,400,'INTERACTIVE_PASSWORD_REQUIRED','Ejecuta esta herramienta en tu consola para escribir la contraseña sin guardarla en archivos.');
  async function question(message) {
    process.stdout.write(message);
    const output=new Writable({write(_chunk,_encoding,done){done();}}),reader=createInterface({input:process.stdin,output,terminal:true});
    try {return await reader.question('');} finally {reader.close();process.stdout.write('\n');}
  }
  const value=parse(password,await question(`Contraseña para ${label}: `));
  ensure(value===await question('Repite la contraseña: '),400,'PASSWORD_MISMATCH','Las contraseñas no coinciden.');return value;
}
// Habilita la cuenta del cliente en desarrollo y cierra sus sesiones anteriores.
export async function verifyLocalClient(ctx,value) {
  ensure(!config.production,403,'LOCAL_TOOL_ONLY','La verificación manual solo está habilitada en el entorno local.');
  const normalized=parse(email,value),user=await ctx.db.collection('users').findOne({email:normalized});
  ensure(user?.role==='client' && await ctx.db.collection('clients').findOne({_id:user._id}),404,'RESOURCE_NOT_FOUND','No existe una solicitud de cliente con ese identificador.');
  await transaction(ctx,async session=>{
    await ctx.db.collection('users').updateOne({_id:user._id},{$set:{active:true,emailVerified:true,activationStatus:'ready',updatedAt:new Date()}},{session});
    await ctx.db.collection('sessions').deleteMany({userId:user._id},{session});
  });
  return {id:user._id.toHexString(),activationStatus:'ready'};
}
// Guarda la contraseña nueva de la cuenta de prueba y cierra sus sesiones.
export async function resetLocalDevelopmentPassword(ctx,value,newPassword) {
  ensure(!config.production,403,'LOCAL_TOOL_ONLY','Esta herramienta solo funciona en el entorno local.');
  const user=await ctx.db.collection('users').findOne({email:parse(email,value),developmentAccount:true});
  ensure(user,404,'RESOURCE_NOT_FOUND','No existe una cuenta local de prueba con ese identificador.');
  const passwordHash=await hashPassword(parse(password,newPassword));
  await transaction(ctx,async session=>{
    await ctx.db.collection('users').updateOne({_id:user._id},{$set:{passwordHash,updatedAt:new Date()}},{session});
    await ctx.db.collection('sessions').deleteMany({userId:user._id},{session});
  });
  return {id:user._id.toHexString(),passwordUpdated:true};
}
