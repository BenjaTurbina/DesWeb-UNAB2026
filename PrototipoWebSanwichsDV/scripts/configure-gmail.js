// Solicita el correo y su contraseña de aplicación para configurar el envío desde Gmail.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { root, config } from '../backend/config.js';
import { readLocalPassword } from '../backend/privacy/local-accounts.js';
import { parse, email } from '../backend/lib/validation.js';
import { ensure } from '../backend/lib/errors.js';

try {
  ensure(!config.production && process.stdin.isTTY,400,'LOCAL_INTERACTIVE_ONLY','Ejecuta esta configuración desde una terminal interactiva del proyecto en desarrollo.');
  const reader=createInterface({input:process.stdin,output:process.stdout});let user;
  try {user=parse(email,(await reader.question('Gmail dedicado del proyecto: ')).trim());} finally {reader.close();}
  ensure(/^[a-z\d._+\-]+@gmail\.com$/i.test(user),400,'GMAIL_REQUIRED','Utiliza una cuenta personal dedicada @gmail.com.');
  console.log('Introduce la contraseña de aplicación de Google (16 letras). No uses la contraseña normal de la cuenta. La entrada estará oculta.');
  const appPassword=(await readLocalPassword('la aplicación SandwichDV en Gmail')).replace(/\s/g,'');
  ensure(/^[a-z]{16}$/i.test(appPassword),400,'APP_PASSWORD_FORMAT','La contraseña de aplicación debe contener 16 letras; se permiten espacios entre grupos.');
  const file=path.join(root,'.env');let content;
  try {content=await fs.readFile(file,'utf8');} catch(error) {if(error.code!=='ENOENT') throw error;throw new Error('Primero ejecuta npm run mongodb:start para preparar .env.');}
  const current=content.match(/^INTEGRATION_ENCRYPTION_KEY=(.*)$/m)?.[1]?.trim();
  const updates={EMAIL_PROVIDER:'gmail',SMTP_USER:user,SMTP_APP_PASSWORD:appPassword,ACCOUNT_EMAIL_DELIVERY_ENABLED:'true'};
  if(!current) updates.INTEGRATION_ENCRYPTION_KEY=randomBytes(32).toString('hex');
  else ensure(/^[a-f\d]{64}$/i.test(current),400,'ENCRYPTION_KEY_INVALID','La clave de integraciones tiene un formato inesperado. Revisa su configuración antes de cambiarla.');
  for(const [key,value] of Object.entries(updates)) {
    const line=new RegExp('^'+key+'=.*$','gm');
    content=line.test(content)?content.replace(line,()=>key+'='+value):content.replace(/\s*$/,'')+'\n'+key+'='+value+'\n';
  }
  const temporary=file+'.'+randomUUID()+'.tmp';
  await fs.writeFile(temporary,content,{mode:0o600,flag:'wx'});
  try {await fs.rename(temporary,file);} finally {await fs.unlink(temporary).catch(()=>{});}
  console.log('Configuración guardada en .env. No se envió ningún correo.');
  console.log('Ejecuta npm run email:check y después reinicia con npm stop y npm start. Se procesarán las solicitudes de correo vigentes.');
} catch(error) {console.error(error.code && typeof error.code==='string'?`${error.code}: ${error.message}`:error.message==='Primero ejecuta npm run mongodb:start para preparar .env.'?error.message:'No se pudo guardar la configuración de Gmail. Revisa la terminal y los permisos de .env.');process.exitCode=1;}
