import { generateKeyPairSync, randomBytes, randomUUID, sign, verify, createPublicKey, createPrivateKey } from 'node:crypto';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import forge from 'node-forge';
import { root } from '../config.js';
import { ensure } from '../lib/errors.js';
import { atomicPrivateJSON,withPrivateLock } from '../lib/private-files.js';
import { readVersionedJSON } from '../lib/versioned-json.js';

export const serviceActors = ['entry','clients','inventory','orders','payments','dispatch','billing','storage','graphql','reporting'];
const DAY = 86400000;
export const identityRotationDays={entry:90,clients:7,inventory:7,orders:15,payments:15,dispatch:15,billing:30,storage:89,graphql:30,reporting:30};
export const integrationDirectory = () => process.env.INTEGRATION_SECRETS_DIR || path.join(root,'.local','integration-identities');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const pair = () => generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
function certificate(keys,actor,issuer,issuerKey,now) {
  const cert=forge.pki.createCertificate(); cert.publicKey=forge.pki.publicKeyFromPem(keys.publicKey);
  cert.serialNumber='01'+randomBytes(15).toString('hex');
  cert.validity.notBefore=new Date(now-60000); cert.validity.notAfter=new Date(now+(actor==='ca'?3650:90)*DAY);
  cert.setSubject([{name:'commonName',value:actor==='ca'?'SandwichDV Local Integration CA':`${actor}.sandwichdv.internal`}]);
  cert.setIssuer(issuer?.subject.attributes || cert.subject.attributes);
  cert.setExtensions(actor==='ca' ? [{name:'basicConstraints',cA:true},{name:'keyUsage',keyCertSign:true,cRLSign:true}] : [
    {name:'basicConstraints',cA:false},{name:'keyUsage',digitalSignature:true,keyEncipherment:true},
    {name:'extKeyUsage',serverAuth:true,clientAuth:true},
    {name:'subjectAltName',altNames:[{type:2,value:`${actor}.sandwichdv.internal`},{type:2,value:'localhost'},{type:7,ip:'127.0.0.1'}]}
  ]);
  cert.sign(forge.pki.privateKeyFromPem(issuerKey || keys.privateKey),forge.md.sha256.create());
  return forge.pki.certificateToPem(cert);
}
async function addIdentity(directory,registry,actor,ca,caKey,now) {
  const keys=pair(),kid=randomUUID(),cert=certificate(keys,actor,ca,caKey,now);
  await fs.writeFile(path.join(directory,`${actor}-${kid}.key`),keys.privateKey,{mode:0o600,flag:'wx'});
  const entry=registry.actors[actor] ||= {current:kid,keys:{}};
  entry.current=kid; entry.keys[kid]={publicKey:keys.publicKey,certificate:cert,createdAt:now,expiresAt:now+90*DAY};
  return kid;
}
// Prepara las identidades y los certificados que usarán las conexiones internas.
export async function provisionIdentities(directory=integrationDirectory()) {
  await fs.mkdir(directory,{recursive:true});
  const file=path.join(directory,'registry.json');
  try { await fs.access(file); return; } catch {}
  let lock;
  try { lock=await fs.open(path.join(directory,'bootstrap.lock'),'wx',0o600); }
  catch (error) {
    if(error.code!=='EEXIST') throw error;
    for(let n=0;n<400;n++) { try { await fs.access(file); return; } catch {} await new Promise(resolve=>setTimeout(resolve,50)); }
    throw new Error('No se pudo inicializar la identidad privada de integración.');
  }
  try {
    const now=Date.now(),keys=pair(),caPem=certificate(keys,'ca',null,null,now),ca=forge.pki.certificateFromPem(caPem);
    await fs.writeFile(path.join(directory,'ca.key'),keys.privateKey,{mode:0o600,flag:'wx'});
    const registry={version:1,ca:caPem,actors:{},revokedTokens:{}};
    for(const actor of serviceActors) await addIdentity(directory,registry,actor,ca,keys.privateKey,now);
    await atomicPrivateJSON(file,registry);
  } finally { await lock.close(); await fs.unlink(path.join(directory,'bootstrap.lock')); }
}

// Indica qué credencial y qué permisos necesita cada llamada entre servicios.
export function serviceScope(target,pathname,method='POST') {
  const pathOnly=pathname.split('?')[0];
  if(pathOnly==='/internal/health') return 'health:read';
  if(pathOnly==='/internal/access-context') return 'session:inspect';
  if(pathOnly==='/internal/address-location') return 'geocoding:resolve';
  if(pathOnly==='/internal/repository') return 'repository:contract';
  if(pathOnly==='/internal/storage') return 'storage:owned';
  if(pathOnly==='/internal/transaction') return 'storage:transaction';
  if(pathOnly==='/internal/events') return 'events:deliver';
  if(pathOnly==='/internal/stock') return 'inventory:reserve';
  if(pathOnly==='/internal/stock-check') return 'inventory:read';
  if(pathOnly==='/internal/stock-config') return 'inventory:configure';
  if(pathOnly==='/grpc/CheckBulkStock') return 'inventory:read';
  if(pathOnly==='/grpc/ReserveStock') return 'inventory:reserve';
  if(pathOnly==='/grpc/StreamKitchenQueue') return 'dispatch:stream';
  if(pathOnly==='/graphql') return 'graphql:query';
  if(pathOnly.startsWith('/media/')) return 'inventory:read';
  if(pathOnly.startsWith('/documents/receipts/') && ['GET','HEAD'].includes(method)) return 'billing:read';
  if(pathOnly.startsWith('/integrations/')) return `${target}:callback`;
  if(pathOnly.startsWith('/api/v1/')) return `${target}:${['GET','HEAD'].includes(method)?'read':'write'}`;
  return 'unlisted';
}
export function scopeAllowed(actor,target,scope) {
  if(scope==='geocoding:resolve') return actor==='orders' && target==='clients';
  if(actor==='entry') return scope==='health:read' || scope==='session:inspect' && target==='clients' || scope==='inventory:configure' && target==='inventory' || scope==='graphql:query' && target==='graphql' || scope===`${target}:read` || scope===`${target}:write` || scope===`${target}:callback` || scope==='inventory:read';
  if(actor==='graphql') return scope==='session:inspect' && target==='clients' || scope==='dispatch:stream' && target==='dispatch' || ['inventory:read','orders:read','payments:read','dispatch:read','reporting:read'].includes(scope);
  if(scope==='session:inspect' && target==='clients') return ['inventory','orders','payments','dispatch','billing','reporting'].includes(actor);
  if(target==='storage') return ['storage:owned','storage:transaction'].includes(scope) && !['entry','graphql','storage'].includes(actor);
  if(scope==='repository:contract') return ['clients','inventory','orders','payments','dispatch','billing'].includes(actor) && ['clients','inventory','orders','payments','dispatch','billing'].includes(target);
  if(scope==='events:deliver') return actor==='orders' && ['inventory','dispatch','reporting'].includes(target) || actor==='payments' && ['inventory','dispatch','billing','reporting'].includes(target) || actor==='billing' && target==='reporting';
  if(target==='inventory' && scope==='inventory:read') return actor==='orders';
  if(target==='inventory' && scope==='inventory:reserve') return ['orders','payments'].includes(actor);
  return actor===target && scope===`${target}:write`;
}

export class ServiceCredentials {
  constructor(actor,directory=integrationDirectory()) { ensure(serviceActors.includes(actor),500,'SERVICE_IDENTITY_UNKNOWN','Identidad técnica desconocida.'); this.actor=actor; this.directory=directory; this.privateKeys=new Map(); }
  registry() { return readVersionedJSON(path.join(this.directory,'registry.json')); }
  material() {
    const registry=this.registry(),identity=registry.actors[this.actor],kid=identity?.current,key=identity?.keys[kid];
    ensure(key && !key.revokedAt && key.expiresAt>Date.now(),503,'SERVICE_IDENTITY_REVOKED','La identidad de integración requiere renovación.');
    if(!this.privateKeys.has(kid)) this.privateKeys.set(kid,readFileSync(path.join(this.directory,`${this.actor}-${kid}.key`),'utf8'));
    return {kid,key,privateKey:this.privateKeys.get(kid),ca:registry.ca};
  }
  issue(target,pathname,method='POST',{now=Date.now(),ttl=60}={}) {
    const scope=serviceScope(target,pathname,method);
    ensure(scopeAllowed(this.actor,target,scope),403,'SERVICE_SCOPE_DENIED','La identidad técnica no tiene permiso para este contrato.');
    const {kid,privateKey}=this.material(),iat=Math.floor(now/1000);
    this.signingKeys ??= new Map();
    if (!this.signingKeys.has(kid)) this.signingKeys.set(kid, createPrivateKey(privateKey));
    const encoded=encode({alg:'RS256',typ:'JWT',kid})+'.'+encode({iss:this.actor,sub:this.actor,aud:target,scp:scope,htm:method,htu:pathname,iat,exp:iat+Math.min(ttl,60),jti:randomUUID()});
    return encoded+'.'+sign('RSA-SHA256',Buffer.from(encoded),this.signingKeys.get(kid)).toString('base64url');
  }
  verify(token,target,pathname,method='POST',now=Date.now()) {
    ensure(typeof token==='string' && token.length<6000,401,'PRIVATE_SERVICE_AUTHENTICATION_REQUIRED','Se requiere una identidad técnica privada.');
    const parts=token.split('.'); let header,claims;
    try { header=JSON.parse(Buffer.from(parts[0],'base64url')); claims=JSON.parse(Buffer.from(parts[1],'base64url')); } catch {}
    const registry=this.registry(),key=registry.actors[claims?.iss]?.keys[header?.kid];
    ensure(parts.length===3 && header?.alg==='RS256' && header.typ==='JWT' && key && !key.revokedAt && key.expiresAt>now && (!key.retireAt || key.retireAt>now) && !registry.revokedTokens[claims?.jti] && verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),createPublicKey(key.publicKey),Buffer.from(parts[2],'base64url')),401,'PRIVATE_SERVICE_AUTHENTICATION_REQUIRED','La credencial técnica no es válida.');
    const seconds=Math.floor(now/1000);
    ensure(claims.sub===claims.iss && claims.aud===target && claims.htm===method && claims.htu===pathname && Number.isInteger(claims.iat) && Number.isInteger(claims.exp) && claims.iat<=seconds+2 && claims.exp>seconds && claims.exp-claims.iat<=60 && typeof claims.jti==='string',401,'PRIVATE_SERVICE_AUTHENTICATION_REQUIRED','La credencial técnica venció o corresponde a otro destino.');
    ensure(claims.scp===serviceScope(target,pathname,method) && scopeAllowed(claims.iss,target,claims.scp),403,'SERVICE_SCOPE_DENIED','La credencial no habilita este contrato.');
    return claims;
  }
  signContext(claims) {
    ensure(['entry','graphql'].includes(this.actor),403,'SERVICE_SCOPE_DENIED','Solo los gateways firman contexto de usuario.');
    const {kid,privateKey}=this.material(),encoded=encode({...claims,issuer:this.actor,kid});
    this.signingKeys ??= new Map();
    if (!this.signingKeys.has(kid)) this.signingKeys.set(kid, createPrivateKey(privateKey));
    return `${encoded}.${sign('RSA-SHA256',Buffer.from(encoded),this.signingKeys.get(kid)).toString('base64url')}`;
  }
  verifyContext(value) {
    const parts=value.split('.'); let claims;
    try { claims=JSON.parse(Buffer.from(parts[0],'base64url')); } catch {}
    const key=this.registry().actors[claims?.issuer]?.keys[claims?.kid];
    ensure(parts.length===2 && ['entry','graphql'].includes(claims?.issuer) && key && !key.revokedAt && key.expiresAt>Date.now() && (!key.retireAt || key.retireAt>Date.now()) && verify('RSA-SHA256',Buffer.from(parts[0]),key.publicKey,Buffer.from(parts[1],'base64url')),401,'GATEWAY_CONTEXT_INVALID','La firma del gateway no es válida.');
    return claims;
  }
  tls() { const {key,privateKey,ca,kid}=this.material(); return {ca:Buffer.from(ca),cert:Buffer.from(key.certificate),key:Buffer.from(privateKey),kid}; }
}

const providers=new Map();
export function serviceCredentials(actor) {
  const directory=integrationDirectory(),key=`${directory}:${actor}`;
  if(!providers.has(key)) providers.set(key,provisionIdentities(directory).then(()=>new ServiceCredentials(actor,directory)).catch(error=>{providers.delete(key);throw error;}));
  return providers.get(key);
}

// Renueva la identidad de un servicio y permite retirar la credencial anterior.
export async function rotateIdentity(actor,{directory=integrationDirectory(),revoke=false,now=Date.now(),ifOlderThan}={}) {
  ensure(serviceActors.includes(actor),400,'SERVICE_IDENTITY_UNKNOWN','Identidad técnica desconocida.');
  await provisionIdentities(directory);
  const file=path.join(directory,'registry.json');
  await withPrivateLock(file,async()=>{
    const registry=JSON.parse(await fs.readFile(file,'utf8')),previous=registry.actors[actor];
    if(ifOlderThan && previous?.keys[previous.current]?.createdAt>ifOlderThan) return;
    for(const key of Object.values(previous?.keys || {})) if(revoke) key.revokedAt=now; else key.retireAt ??= now+DAY;
    await addIdentity(directory,registry,actor,forge.pki.certificateFromPem(registry.ca),await fs.readFile(path.join(directory,'ca.key'),'utf8'),now);
    await atomicPrivateJSON(file,registry);
  });
}
export async function revokeServiceToken(jti,{directory=integrationDirectory(),expiresAt=Date.now()+60000}={}) {
  ensure(typeof jti==='string' && /^[a-f\d-]{36}$/i.test(jti),400,'TOKEN_ID_INVALID','Identificador de token inválido.');
  const file=path.join(directory,'registry.json');
  await withPrivateLock(file,async()=>{
    const registry=JSON.parse(await fs.readFile(file,'utf8'));
    registry.revokedTokens=Object.fromEntries(Object.entries(registry.revokedTokens).filter(([,expiry])=>expiry>Date.now()));
    registry.revokedTokens[jti]=expiresAt; await atomicPrivateJSON(file,registry);
  });
}
// Revisa la vigencia de las identidades y renueva las que lo necesitan.
export async function maintainIdentities(directory=integrationDirectory()) {
  await provisionIdentities(directory);
  const registry=JSON.parse(await fs.readFile(path.join(directory,'registry.json'),'utf8'));
  for(const actor of serviceActors) {
    const threshold=Date.now()-identityRotationDays[actor]*DAY+3600000;
    if(!registry.actors[actor] || registry.actors[actor].keys[registry.actors[actor].current].createdAt<threshold) await rotateIdentity(actor,{directory,ifOlderThan:threshold});
  }
}
