// Solicita la clave de Geoapify en la terminal y guarda la configuración local.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { root, config } from '../backend/config.js';
import { ensure } from '../backend/lib/errors.js';

try {
  ensure(!config.production && process.stdin.isTTY,400,'LOCAL_INTERACTIVE_ONLY','Ejecuta esta configuración en una terminal interactiva del proyecto local.');
  console.log('Copia la API key del proyecto de Geoapify. La entrada estará oculta.');
  const output=new Writable({write(_chunk,_encoding,done){done();}});
  const reader=createInterface({input:process.stdin,output,terminal:true});let key;
  process.stdout.write('API key de Geoapify: ');
  try {key=(await reader.question('')).trim();} finally {reader.close();process.stdout.write('\n');}
  ensure(/^[a-z\d_-]{16,128}$/i.test(key),400,'API_KEY_FORMAT','La clave no tiene el formato esperado. Copia únicamente la API key de Geoapify.');
  const file=path.join(root,'.env');let content;
  try {content=await fs.readFile(file,'utf8');} catch {throw new Error('Primero prepara el proyecto con npm run mongodb:start.');}
  const current=content.match(/^INTEGRATION_ENCRYPTION_KEY=(.*)$/m)?.[1]?.trim();
  const updates={GEOCODING_PROVIDER:'geoapify',GEOAPIFY_API_KEY:key,GEOAPIFY_DAILY_LIMIT:'200'};
  if(!current) updates.INTEGRATION_ENCRYPTION_KEY=randomBytes(32).toString('hex');
  else ensure(/^[a-f\d]{64}$/i.test(current),400,'ENCRYPTION_KEY_INVALID','Revisa la configuración privada de integraciones antes de continuar.');
  for(const [name,value] of Object.entries(updates)) {
    const line=new RegExp('^'+name+'=.*$','gm');
    content=line.test(content)?content.replace(line,()=>name+'='+value):content.replace(/\s*$/,'')+'\n'+name+'='+value+'\n';
  }
  const temporary=file+'.'+randomUUID()+'.tmp';await fs.writeFile(temporary,content,{mode:0o600,flag:'wx'});
  try {await fs.rename(temporary,file);} finally {await fs.unlink(temporary).catch(()=>{});}
  console.log('Configuración guardada en .env. No se realizaron consultas externas.');
  console.log('Ejecuta npm run geocoding:status y reinicia con npm stop y npm start.');
} catch(error) {console.error(error.code && typeof error.code==='string'?`${error.code}: ${error.message}`:error.message==='Primero prepara el proyecto con npm run mongodb:start.'?error.message:'No se pudo guardar la configuración de Geoapify. Revisa la terminal y los permisos de .env.');process.exitCode=1;}
