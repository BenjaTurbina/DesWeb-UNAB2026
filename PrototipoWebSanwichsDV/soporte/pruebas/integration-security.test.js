// Comprueba las credenciales y los permisos de las conexiones entre servicios.
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes,randomUUID } from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { root,config } from '../../backend/config.js';
import { provisionIdentities,ServiceCredentials,rotateIdentity,revokeServiceToken,serviceScope } from '../../backend/integration/credentials.js';
import { SecretProvider } from '../../backend/gateway/secret-provider.js';
import { maintainGatewaySecrets,rotateGatewaySecret } from '../../backend/gateway/hmac-secrets.js';
import { ApiGateway } from '../../backend/gateway/api-gateway.js';
import { RateLimitPolicy } from '../../backend/gateway/policies.js';
import { routeControls } from '../../backend/gateway/route-controls.js';
import { secretCatalog } from '../../backend/integration/secret-catalog.js';
import { withPolicies } from '../../backend/access/policies.js';
import { createGrpcServer,grpcAdapter } from '../../backend/integration/grpc.js';
import { ObjectId } from 'mongodb';
import { systemEnvironment,childExecArguments } from '../../backend/integration/environment.js';
import { RotatingCertificates } from '../../backend/integration/certificates.js';

let directory,previousDirectory;
before(async()=>{
  directory=await fs.mkdtemp(path.join(root,'.local','integration-security-test-'));
  previousDirectory=process.env.INTEGRATION_SECRETS_DIR;process.env.INTEGRATION_SECRETS_DIR=directory;
  await provisionIdentities(directory);
});
after(async()=>{
  if(previousDirectory===undefined) delete process.env.INTEGRATION_SECRETS_DIR;else process.env.INTEGRATION_SECRETS_DIR=previousDirectory;
  const resolved=path.resolve(directory),parent=path.join(root,'.local');
  assert.equal(path.dirname(resolved),parent);assert.ok(path.basename(resolved).startsWith('integration-security-test-'));
  await fs.rm(resolved,{recursive:true,force:true});
});
test('M6: JWT técnico liga emisor, destino, verbo y ruta; no habilita escritura con credencial de lectura',()=>{
  const entry=new ServiceCredentials('entry',directory),inventory=new ServiceCredentials('inventory',directory),orders=new ServiceCredentials('orders',directory);
  const token=entry.issue('inventory','/api/v1/products','GET');
  assert.equal(inventory.verify(token,'inventory','/api/v1/products','GET').scp,'inventory:read');
  for(const [target,route,method] of [['orders','/api/v1/products','GET'],['inventory','/api/v1/products','POST'],['inventory','/api/v1/products?scope=admin','GET']]) assert.throws(()=>inventory.verify(token,target,route,method),{status:401});
  assert.throws(()=>inventory.verify(token,'inventory','/api/v1/products','GET',Date.now()+61000),{status:401});
  const parts=token.split('.');parts[1]=Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(parts[1],'base64url')),iss:'orders'})).toString('base64url');
  assert.throws(()=>inventory.verify(parts.join('.'),'inventory','/api/v1/products','GET'),{status:401});
  assert.throws(()=>orders.issue('inventory','/api/v1/products','POST'),{status:403});
  assert.throws(()=>new ServiceCredentials('graphql',directory).issue('storage','/internal/storage'),{status:403});
});
test('M6: rotación mantiene traslape, revocación por identidad o por jti surte efecto sin reiniciar',async()=>{
  const entry=new ServiceCredentials('entry',directory),inventory=new ServiceCredentials('inventory',directory);
  const old=entry.issue('inventory','/api/v1/products','GET');
  await rotateIdentity('entry',{directory});
  assert.equal(inventory.verify(old,'inventory','/api/v1/products','GET').iss,'entry');
  const token=entry.issue('inventory','/api/v1/products','GET'),claims=inventory.verify(token,'inventory','/api/v1/products','GET');
  await revokeServiceToken(claims.jti,{directory});assert.throws(()=>inventory.verify(token,'inventory','/api/v1/products','GET'),{status:401});
  await rotateIdentity('entry',{directory,revoke:true});assert.throws(()=>inventory.verify(old,'inventory','/api/v1/products','GET'),{status:401});
  assert.equal(inventory.verify(entry.issue('inventory','/api/v1/products','GET'),'inventory','/api/v1/products','GET').iss,'entry');
});
test('M6: el verificador interno usa clave pública y solo los gateways firman contexto de usuario',()=>{
  const gateway=new ServiceCredentials('entry',directory),inventory=new ServiceCredentials('inventory',directory);
  const value=gateway.signContext({target:'orders',userId:'test',requestId:randomUUID()});
  assert.equal(inventory.verifyContext(value).target,'orders');
  assert.throws(()=>inventory.signContext({userId:'forged'}),{status:403});
  assert.throws(()=>inventory.verifyContext(value+'a'),{status:401});
});
test('M6: cambios concurrentes no pierden revocaciones y la rotación actualiza certificados TLS',async()=>{
  const entry=new ServiceCredentials('entry',directory),inventory=new ServiceCredentials('inventory',directory);
  const tokens=Array.from({length:2},()=>entry.issue('inventory','/api/v1/products','GET'));
  await Promise.all(tokens.map(token=>revokeServiceToken(inventory.verify(token,'inventory','/api/v1/products','GET').jti,{directory})));
  for(const token of tokens) assert.throws(()=>inventory.verify(token,'inventory','/api/v1/products','GET'),{status:401});
  const certificates=new RotatingCertificates(inventory);const seen=[];
  certificates.addIdentityCertificateListener(update=>seen.push(update.certificate));
  await Promise.resolve();
  try {await rotateIdentity('inventory',{directory});certificates.refresh();assert.equal(seen.length,2);assert.equal(seen[0].equals(seen[1]),false);}
  finally {certificates.close();}
});
test('M6: cada proceso recibe solo sus secretos y no vuelve a cargar el archivo de entorno del supervisor',()=>{
  const source={PATH:'system-path',MONGODB_URI:'test-database-uri',PAYMENT_ADAPTER_TOKEN:'test-payment-token',EMAIL_ADAPTER_TOKEN:'test-email-token',RESEND_API_KEY:'test-resend-key',INTEGRATION_ENCRYPTION_KEY:'test-encryption-key',EMAIL_SERVICE_TOKEN:'test-purpose-token'};
  assert.equal(systemEnvironment('storage',source).MONGODB_URI,source.MONGODB_URI);
  for(const actor of ['entry','inventory','dispatch','graphql']) {
    const env=systemEnvironment(actor,source);
    assert.deepEqual(Object.keys(env).sort(),['PATH','SANDWICH_SYSTEM_NAME'].sort());
  }
  assert.equal(systemEnvironment('payments',source).PAYMENT_ADAPTER_TOKEN,source.PAYMENT_ADAPTER_TOKEN);
  assert.equal(systemEnvironment('clients',source).EMAIL_ADAPTER_TOKEN,source.EMAIL_ADAPTER_TOKEN);
  assert.equal(systemEnvironment('billing',source).EMAIL_SERVICE_TOKEN,undefined);
  assert.deepEqual(childExecArguments(['--env-file-if-exists=.env','--trace-warnings','--env-file','private.env']),['--trace-warnings']);
});
test('M6: rotar secretos de sesión y CSRF conserva sesiones durante el traslape y permite revocarlas',async()=>{
  const file=path.join(directory,'gateway-test.json');await maintainGatewaySecrets(file);
  const provider=new SecretProvider(JSON.parse(await fs.readFile(file,'utf8')),null,file),sid=randomBytes(32).toString('hex');
  const cookie=provider.signSession(sid,new Date(Date.now()+3600000)),csrf=provider.csrfToken(sid);
  await Promise.all([rotateGatewaySecret('session',{file}),rotateGatewaySecret('csrf',{file})]);
  assert.equal(provider.readSession(cookie).sid,sid);assert.ok(provider.verifyCsrf(csrf,sid));
  await rotateGatewaySecret('session',{file,revoke:true});await rotateGatewaySecret('csrf',{file,revoke:true});
  assert.equal(provider.readSession(cookie),null);assert.equal(provider.verifyCsrf(csrf,sid),false);assert.ok(provider.legacyRevokedBefore);
});
  test('M6: veintidós contratos conservan referencia simbólica de credencial y controles por ruta',()=>{
    assert.equal(Object.keys(routeControls).filter(id=>/^S\d+$/.test(id)).length,22);
  assert.equal(routeControls.A10.credential,'clients-write-token');
  for(const route of Object.values(routeControls)) assert.ok(secretCatalog[route.credential]);
  assert.equal(routeControls.S03.timeoutMs,1500);assert.equal(routeControls.S19.timeoutMs,2000);
  assert.equal(serviceScope('inventory','/api/v1/products','GET'),'inventory:read');
});
test('M6: contratos inválidos y montos enviados por navegador se rechazan antes del reenvío',async()=>{
  let forwarded=0;
  const app=express();app.use(cookieParser(),express.json({limit:'4mb'}));
  const provider=new SecretProvider(Object.fromEntries(['session','csrf','context'].map(purpose=>[purpose,randomBytes(32).toString('hex')])));
  const forward=()=>{forwarded++;};forward.context=async()=>({user:{_id:new ObjectId(),role:'client',active:true,emailVerified:true,activationStatus:'ready'},session:{csrfToken:'test-csrf'}});
  new ApiGateway({operations:withPolicies([['S07','post','/orders',()=>{}],['S08','post','/payments',()=>{}]]),forward,secretProvider:async()=>provider}).install(app);
  app.use((error,req,res,next)=>res.status(error.status || 500).json({error:{code:error.code}}));
  const post=(path,body,key)=>request(app).post('/api/v1'+path).set('Cookie','sid='+'a'.repeat(64)).set('Origin',config.origin).set('X-CSRF-Token','test-csrf').set('Idempotency-Key',key).send(body);
  await post('/orders',{quoteId:new ObjectId().toHexString()},'not-a-uuid').expect(400);
  await post('/payments',{orderId:new ObjectId().toHexString(),paymentMethod:'webpay',amount:1},randomUUID()).expect(422);
  assert.equal(forwarded,0);
});
test('M6: registro permite cinco solicitudes por minuto y recuperación tres por hora normalizando correo',async()=>{
  const app=express();RateLimitPolicy.install(app);app.use(express.json());RateLimitPolicy.recovery(app);
  app.post('/api/v1/clients',(req,res)=>res.sendStatus(202));app.post('/api/v1/password-recovery-requests',(req,res)=>res.sendStatus(202));
  app.use((error,req,res,next)=>res.status(error.status).json({error:{code:error.code}}));
  for(let index=0;index<5;index++) await request(app).post('/api/v1/clients').send({}).expect(202);
  await request(app).post('/api/v1/clients').send({}).expect(429);
  for(const email of ['unknown@example.test','UNKNOWN@example.test',' unknown@example.test ']) await request(app).post('/api/v1/password-recovery-requests').send({email}).expect(202);
  const rejected=await request(app).post('/api/v1/password-recovery-requests').send({email:'unknown@example.test'}).expect(429);assert.equal(rejected.headers['retry-after'],'3600');
});
test('M6: gRPC exige identidad autorizada con mTLS y cancela inventario al vencer 800 ms',async()=>{
  const adapter=grpcAdapter('orders',4500),unauthorized=grpcAdapter('graphql',4500);
  const server=await createGrpcServer({name:'inventory',base:4500,db:{collection:()=>({findOne:async()=>{await new Promise(resolve=>setTimeout(resolve,1000));return {_id:new ObjectId(),active:true};},find:()=>({toArray:async()=>[]})})}});
  const input={branchId:new ObjectId(),items:[{productId:new ObjectId(),quantity:1}]};
  try {
    await assert.rejects(unauthorized.checkStock(input),{status:403});
    const started=Date.now();await assert.rejects(adapter.checkStock(input),{status:504});assert.ok(Date.now()-started<1500);
  } finally {adapter.close();unauthorized.close();await server.close();}
});

test('M9: gRPC devuelve disponibilidad tipada para lotes con stock insuficiente',async()=>{
  const adapter=grpcAdapter('orders',4500),branchId=new ObjectId(),productId=new ObjectId();let reads=0;
    const db={collection:name=>({findOne:async()=>{reads++;return {_id:branchId,active:true};},find:()=>({toArray:async()=>{reads++;return name==='products'?[{_id:productId,name:'Producto de prueba',price:6500}]:name==='inventoryLevels'?[{_id:`${branchId}:${productId}`,branchId,productId,quantity:2,reserved:0}]:[];}})})};
  const server=await createGrpcServer({name:'inventory',base:4500,db});
  try {
      const excessive=await adapter.checkStock({branchId,items:[{productId,quantity:100}]});assert.equal(excessive.all_available,false);assert.equal(excessive.items[0].available,false);assert.equal(excessive.items[0].available_quantity,2);
      const result=await adapter.checkStock({branchId,items:[{productId,quantity:1}]});assert.equal(result.all_available,true);assert.equal(result.items[0].unit_price,6500);assert.ok(Number(result.verified_at_unix)>0);
  } finally {adapter.close();await server.close();}
});
