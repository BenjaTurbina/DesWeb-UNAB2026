// Prepara y renueva las claves que protegen las sesiones y los formularios.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { root } from '../config.js';
import { ensure } from '../lib/errors.js';
import { atomicPrivateJSON,withPrivateLock } from '../lib/private-files.js';
import { sessionLifetimeMs } from '../privacy/policy.js';

export const gatewaySecretFile=()=>path.join(root,'.local','gateway-secrets.json');
export async function maintainGatewaySecrets(file=gatewaySecretFile(),now=Date.now()) {
  await fs.mkdir(path.dirname(file),{recursive:true});
  let data;
  try { data=JSON.parse(await fs.readFile(file,'utf8')); }
  catch(error) {
    if(error.code!=='ENOENT') throw error;
    data=Object.fromEntries(['session','csrf','context'].map(purpose=>[purpose,randomBytes(32).toString('hex')]));
    try { await fs.writeFile(file,JSON.stringify(data),{flag:'wx',mode:0o600}); }
    catch(error) { if(error.code!=='EEXIST') throw error;data=JSON.parse(await fs.readFile(file,'utf8')); }
  }
  if(!data.createdAt) await withPrivateLock(file,async()=>{
    data=JSON.parse(await fs.readFile(file,'utf8'));
    if(!data.createdAt) {data.createdAt={session:now,csrf:now};data.previous={session:[],csrf:[]};data.legacyRevokedBefore=0;await atomicPrivateJSON(file,data);}
  });
  for(const purpose of ['session','csrf']) if(data.createdAt[purpose]<=now-30*86400000) await rotateGatewaySecret(purpose,{file,now,ifOlderThan:now-30*86400000});
}
// Renueva la clave y conserva temporalmente la anterior cuando no se pide revocarla.
export async function rotateGatewaySecret(purpose,{file=gatewaySecretFile(),revoke=false,now=Date.now(),ifOlderThan}={}) {
  ensure(['session','csrf'].includes(purpose),400,'SECRET_PURPOSE_INVALID','La referencia de secreto no es válida.');
  await withPrivateLock(file,async()=>{
    const data=JSON.parse(await fs.readFile(file,'utf8'));
    data.createdAt ??= {session:now,csrf:now};data.previous ??= {session:[],csrf:[]};
    if(ifOlderThan && data.createdAt[purpose]>ifOlderThan) return;
    data.previous[purpose]=revoke?[]:[...(data.previous[purpose] || []).filter(item=>item.validUntil>now),{value:data[purpose],validUntil:now+sessionLifetimeMs}];
    data[purpose]=randomBytes(32).toString('hex');data.createdAt[purpose]=now;
    if(purpose==='session' && revoke) data.legacyRevokedBefore=now;
    await atomicPrivateJSON(file,data);
  });
}
