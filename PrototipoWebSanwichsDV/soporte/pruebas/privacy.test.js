// Comprueba el cifrado y el tratamiento de los datos personales en las operaciones del sistema.
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID,randomBytes,scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import https from 'node:https';
import express from 'express';
import request from 'supertest';
import { ObjectId } from 'mongodb';
import { parseOptions } from '@node-rs/argon2';
import { connectDatabase,createIndexes,validatePersistenceOptions } from '../../backend/db.js';
import { config,root } from '../../backend/config.js';
import { createApp } from '../../backend/app.js';
import { hashPassword,verifyPassword,newSession,hash } from '../../backend/lib/security.js';
import { SecretProvider } from '../../backend/gateway/secret-provider.js';
import { migratePersonalData } from '../../backend/privacy/migration.js';
import { purgeClosedOrderAddresses } from '../../backend/privacy/retention.js';
import { safeLog } from '../../backend/privacy/logging.js';
import { verifyLocalClient,resetLocalDevelopmentPassword } from '../../backend/privacy/local-accounts.js';
import { createPrivateHttpsServer,createPublicServer,privateFetch,closePrivateConnections } from '../../backend/integration/private-http.js';
import { serviceCredentials } from '../../backend/integration/credentials.js';
import { authenticate } from '../../backend/systems/transport.js';
import { DataProtector } from '../../backend/privacy/data-keys.js';

const database='sandwichdv_privacy_test_'+randomUUID().replaceAll('-','');
let ctx,user,app,agent,csrf,cookie;
const password='Privacy-Test-Password-2026!';
before(async()=>{ctx=await connectDatabase(database);await createIndexes(ctx.db);});
after(async()=>{closePrivateConnections();if(/^sandwichdv_privacy_test_[a-f\d]{32}$/.test(ctx.db.databaseName)) await ctx.db.dropDatabase();await ctx.client.close();});

test('M7: MongoDB guarda campos personales cifrados e índices ciegos sin cambiar sus tipos ni unicidad',async()=>{
  user={_id:new ObjectId(),name:'PERSONAL_NAME_SENTINEL',email:'personal-email-sentinel@example.test',role:'client',passwordHash:await hashPassword(password),active:true,emailVerified:true,activationStatus:'ready'};
  await ctx.db.collection('users').insertOne(user);
  const profile={_id:user._id,run:'12345678-5',birthDate:'1992-06-18',sex:'male',phone:'+56912345678',address:{street:'PRIVATE_STREET_SENTINEL 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana',notes:'PRIVATE_NOTES_SENTINEL'}};
  await ctx.db.collection('clients').insertOne(profile);
  const raw=await ctx.rawDb.collection('users').findOne({_id:user._id}),rawProfile=await ctx.rawDb.collection('clients').findOne({_id:user._id});
  assert.equal(raw.email._protected,1);assert.equal(raw.name._protected,1);assert.equal(rawProfile.run._protected,1);assert.equal(rawProfile.address._protected,1);
  const serialized=JSON.stringify({raw,rawProfile});
  for(const value of [user.name,user.email,profile.run,profile.phone,profile.address.street,profile.address.notes]) assert.ok(!serialized.includes(value));
  assert.equal((await ctx.db.collection('users').findOne({email:user.email})).name,user.name);
  assert.deepEqual(await ctx.db.collection('clients').findOne({run:profile.run}),profile);
  await assert.rejects(ctx.db.collection('users').insertOne({...user,_id:new ObjectId(),email:user.email.toUpperCase()}),error=>error.code===11000 && Boolean(error.keyPattern.email));
  const first=raw.email,wrongId=new ObjectId();assert.throws(()=>ctx.db.privacyProtector.decrypt(first,'users',wrongId,'email'),{status:503});
});
test('M7: snapshot, motivo de anulación y respuesta idempotente quedan cifrados y siguen actualizándose',async()=>{
  const order={_id:new ObjectId(),clientId:user._id,status:'payment_confirmed',contact:{name:user.name,email:user.email,phone:'+56912345678'},delivery:{method:'delivery',address:{street:'ORDER_STREET_SENTINEL',commune:'Recoleta'}},cancellation:{reason:'CANCELLATION_REASON_SENTINEL',cancelledAt:new Date()}};
  await ctx.db.collection('orders').insertOne(order);
  await ctx.db.collection('orders').updateOne({_id:order._id},{$set:{'delivery.address':{street:'UPDATED_STREET_SENTINEL',commune:'Santiago'},'cancellation.reason':'UPDATED_REASON_SENTINEL'}});
  const raw=await ctx.rawDb.collection('orders').findOne({_id:order._id});
  assert.equal(raw.contact._protected,1);assert.equal(raw.delivery.address._protected,1);assert.equal(raw.cancellation.reason._protected,1);
  assert.ok(!JSON.stringify(raw).includes('UPDATED_'));
  assert.equal((await ctx.db.collection('orders').findOne({_id:order._id})).delivery.address.street,'UPDATED_STREET_SENTINEL');
  await ctx.db.collection('idempotency').insertOne({actor:user._id.toHexString(),service:'S07',key:randomUUID(),response:{data:{order}}});
  assert.equal((await ctx.rawDb.collection('idempotency').findOne({})).response._protected,1);
});
test('M7: migración de datos existentes conserva información y genera respaldo cifrado recuperable',async()=>{
  const legacy={_id:new ObjectId(),name:'LEGACY_NAME_SENTINEL',email:'legacy-migration@example.test',role:'client',active:true,createdAt:new Date('2026-01-01T00:00:00Z')};
  await ctx.rawDb.collection('users').insertOne(legacy);
  const changed=await migratePersonalData(ctx.rawDb,ctx.client,ctx.db.privacyProtector);
  assert.equal(changed.users,1);assert.deepEqual(await ctx.db.collection('users').findOne({email:legacy.email}),legacy);
  assert.equal((await ctx.rawDb.collection('users').findOne({_id:legacy._id})).email._protected,1);
  const directory=path.join(root,'.local','privacy-migrations');let found=false;
  for(const file of await fs.readdir(directory)) {
    if(!/^[a-f\d-]{36}\.json$/i.test(file)) continue;
    const text=await fs.readFile(path.join(directory,file),'utf8'),backup=JSON.parse(text);
    if(backup.database!==database) continue;
    assert.ok(!text.includes(legacy.email));assert.ok(!text.includes(legacy.name));
    const original=ctx.db.privacyProtector.decrypt(backup.encrypted,'migration',backup.backupId,'backup');
    assert.equal(original.documents[0].email,legacy.email);found=true;
  }
  assert.equal(found,true);assert.deepEqual(await migratePersonalData(ctx.rawDb,ctx.client,ctx.db.privacyProtector),{});
});
test('M7: Argon2id usa 64 MiB, tres pasadas y sal única; una cuenta scrypt se actualiza al ingresar',async()=>{
  const second=await hashPassword(password),options=parseOptions(second);
  assert.equal(options.memoryCost,65536);assert.equal(options.timeCost,3);assert.equal(options.saltLen,16);assert.notEqual(second,user.passwordHash);
  const salt=randomBytes(16).toString('hex'),key=await promisify(scryptCallback)(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
  await ctx.db.collection('users').updateOne({_id:user._id},{$set:{passwordHash:`scrypt:${salt}:${key.toString('hex')}`}});
  app=createApp({...ctx,rateLimits:false,cards:{configured:()=>true,start:()=>{throw new Error('No debe llamar al banco.');}}});
  agent=request.agent(app);csrf=(await agent.get('/api/v1/session')).body.data.csrfToken;
  const login=await agent.post('/api/v1/session').set('Origin',config.origin).set('X-CSRF-Token',csrf).send({email:user.email,password}).expect(200);
  csrf=login.body.data.csrfToken;cookie=login.headers['set-cookie'][0].split(';')[0];
  assert.ok((await ctx.db.collection('users').findOne({_id:user._id})).passwordHash.startsWith('$argon2id$'));
  assert.ok(!JSON.stringify(login.body).includes('passwordHash'));assert.ok(!JSON.stringify(login.body).includes(password));
});
test('M7: sesión y CSRF duran como máximo dos horas; cookie usa HttpOnly y SameSite Strict',async()=>{
  const provider=await SecretProvider.local(),sid=provider.readSession(cookie.slice(4)).sid;
  const session=await ctx.db.collection('sessions').findOne({tokenHash:hash(sid)});
  assert.equal(session.expiresAt-session.createdAt,7200000);
  assert.equal((await ctx.rawDb.collection('sessions').findOne({_id:session._id})).csrfToken._protected,1);
  const production=config.production,flags=[];
  try {
    config.production=true;
    await newSession({db:ctx.db,secretProvider:provider,res:{cookie:(_name,_value,options)=>flags.push(options)}});
  } finally {config.production=production;}
  assert.deepEqual(flags[0],{httpOnly:true,secure:true,sameSite:'strict',path:'/',maxAge:7200000});
  await ctx.db.collection('sessions').updateOne({_id:session._id},{$set:{createdAt:new Date(Date.now()-7200001),expiresAt:new Date(Date.now()+3600000)}});
  const denied=await request(app).put('/api/v1/me/profile').set('Cookie',cookie).set('Origin',config.origin).set('X-CSRF-Token',csrf).send({name:'No autorizado',address:{street:'Calle prueba 123',commune:'Santiago',province:'Santiago',region:'Metropolitana'}}).expect(401);
  assert.equal(denied.body.error.code,'AUTHENTICATION_REQUIRED');
});
test('M7: PAN, CVV y expiración no entran en inscripción de tarjetas ni se guardan',async()=>{
  const fresh=request.agent(app),session=(await fresh.get('/api/v1/session')).body.data;
  const login=await fresh.post('/api/v1/session').set('Origin',config.origin).set('X-CSRF-Token',session.csrfToken).send({email:user.email,password}).expect(200);
  await fresh.post('/api/v1/me/payment-method-enrollments').set('Origin',config.origin).set('X-CSRF-Token',login.body.data.csrfToken).send({pan:'4051885600446623',cvv:'123',expiration:'12/30'}).expect(422);
  assert.equal(await ctx.db.collection('savedPaymentMethods').countDocuments(),0);assert.equal(await ctx.db.collection('cardEnrollments').countDocuments(),0);
});
test('M7: retención elimina dirección exacta solo en pedidos cerrados hace más de un año',async()=>{
  const now=new Date('2026-11-06T12:00:00Z'),old=new Date('2025-11-05T12:00:00Z');
  const orders=[
    {_id:new ObjectId(),status:'payment_confirmed',delivery:{method:'delivery',deliveredAt:old,address:{street:'OLD_STREET_SENTINEL',commune:'Recoleta',notes:'PRIVATE_NOTE'}}},
    {_id:new ObjectId(),status:'cancelled',cancellation:{reason:'Se conserva para auditoría.',cancelledAt:old},delivery:{method:'delivery',address:{street:'CANCELLED_STREET_SENTINEL',commune:'Recoleta'}}},
    {_id:new ObjectId(),status:'payment_confirmed',delivery:{method:'delivery',deliveredAt:now,address:{street:'RECENT_STREET_SENTINEL',commune:'Recoleta'}}},
    {_id:new ObjectId(),status:'payment_confirmed',delivery:{method:'delivery',address:{street:'OPEN_STREET_SENTINEL',commune:'Recoleta'}}}
  ];for(const order of orders) order.number='RET-'+order._id.toHexString();await ctx.db.collection('orders').insertMany(orders);
  assert.deepEqual(await purgeClosedOrderAddresses(ctx,now),{addressesPurged:2});
  for(const order of orders.slice(0,2)) assert.deepEqual((await ctx.db.collection('orders').findOne({_id:order._id})).delivery.address,{commune:'Recoleta'});
  assert.equal((await ctx.db.collection('orders').findOne({_id:orders[1]._id})).cancellation.reason,'Se conserva para auditoría.');
  for(const order of orders.slice(2)) assert.equal((await ctx.db.collection('orders').findOne({_id:order._id})).delivery.address.street,order.delivery.address.street);
  assert.deepEqual(await purgeClosedOrderAddresses(ctx,now),{addressesPurged:0});
});
test('M7: logs solo contienen correlación, verbo, estado y duración; nunca cuerpos, URL ni secretos',()=>{
  const output=[];safeLog({requestId:randomUUID(),method:'POST',status:422,durationMs:1.234,password:'SECRET_SENTINEL',cookie:'SECRET_SENTINEL',csrf:'SECRET_SENTINEL',url:'?email=SECRET_SENTINEL',error:new Error('SECRET_SENTINEL'),body:{phone:'SECRET_SENTINEL',address:'SECRET_SENTINEL'}},value=>output.push(value));
  assert.ok(!output[0].includes('SECRET_SENTINEL'));assert.deepEqual(Object.keys(JSON.parse(output[0])),['requestId','method','status','durationMs']);
});
test('M7: producción rechaza MongoDB sin autenticación o TLS y exige referencias privadas de cifrado',async()=>{
  assert.throws(()=>validatePersistenceOptions({},true),{code:'DATABASE_AUTH_REQUIRED'});
  assert.throws(()=>validatePersistenceOptions({credentials:{username:'test',password:'test'}},true),{code:'DATABASE_TLS_REQUIRED'});
  assert.doesNotThrow(()=>validatePersistenceOptions({credentials:{username:'test',password:'test'},tls:true},true));
  const previous=config.production,keyFile=process.env.DATA_ENCRYPTION_KEY_FILE;
  try {config.production=true;delete process.env.DATA_ENCRYPTION_KEY_FILE;await assert.rejects(DataProtector.local(database),{code:'DATA_KEY_CONFIGURATION_REQUIRED'});}
  finally {config.production=previous;if(keyFile!==undefined) process.env.DATA_ENCRYPTION_KEY_FILE=keyFile;}
});
test('M7: verificación manual encuentra cuentas cifradas y restablecimiento local revoca sesiones',async()=>{
  await ctx.db.collection('users').updateOne({_id:user._id},{$set:{active:false,emailVerified:false,activationStatus:'pending'}});
  assert.equal((await verifyLocalClient(ctx,user.email)).activationStatus,'ready');
  const developer={_id:new ObjectId(),name:'Cuenta local de pruebas',email:'development-privacy@example.test',developmentAccount:true,passwordHash:await hashPassword(password),role:'administrator',active:true,emailVerified:true,activationStatus:'ready'};
  await ctx.db.collection('users').insertOne(developer);await ctx.db.collection('sessions').insertOne({tokenHash:randomUUID(),userId:developer._id,csrfToken:'test',expiresAt:new Date(Date.now()+10000)});
  await resetLocalDevelopmentPassword(ctx,developer.email,password+'new');
  assert.ok(await verifyPassword(password+'new',(await ctx.db.collection('users').findOne({_id:developer._id})).passwordHash));
  assert.equal(await ctx.db.collection('sessions').countDocuments({userId:developer._id}),0);
});
test('M7: HTTPS exige TLS 1.3; servicios internos exigen certificado y lo vinculan al JWT',async()=>{
  const app=express();app.use(authenticate({},['entry'],'inventory'));app.get('/api/v1/products',(req,res)=>res.json({protocol:req.socket.getProtocol()}));
  const server=await createPrivateHttpsServer('inventory',app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=`https://127.0.0.1:${server.address().port}/api/v1/products`,identity=await serviceCredentials('entry'),tls=identity.tls();
  const token=identity.issue('inventory','/api/v1/products','GET'),headers={'X-Sandwich-Caller':'entry','X-Sandwich-Service-Authorization':'Bearer '+token};
  const tlsRequest=(url,options)=>new Promise((resolve,reject)=>{const req=https.get(url,{servername:'inventory.sandwichdv.internal',...options,signal:AbortSignal.timeout(2000)},res=>{res.resume();res.once('end',()=>resolve(res.statusCode));});req.once('error',reject);});
  let publicServer;
  try {
    const valid=await privateFetch('entry','inventory',address,{headers});assert.equal(valid.status,200);assert.equal((await valid.json()).protocol,'TLSv1.3');
    await assert.rejects(tlsRequest(address,{ca:tls.ca}));
    await assert.rejects(tlsRequest(address,{ca:tls.ca,cert:tls.cert,key:tls.key,maxVersion:'TLSv1.2'}));
    assert.equal((await privateFetch('orders','inventory',address,{headers})).status,401);
    await assert.rejects(createPublicServer(express(),{origin:'http://example.test',host:'0.0.0.0'}),{code:'PUBLIC_TLS_REQUIRED'});
    publicServer=await createPublicServer(express().get('/',(_req,res)=>res.sendStatus(200)),{origin:'https://localhost',host:'127.0.0.1'});
    await new Promise(resolve=>publicServer.listen(0,'127.0.0.1',resolve));
    assert.equal(await tlsRequest(`https://127.0.0.1:${publicServer.address().port}/`,{ca:tls.ca,servername:'entry.sandwichdv.internal'}),200);
  } finally {closePrivateConnections();await new Promise(resolve=>server.close(resolve));if(publicServer) await new Promise(resolve=>publicServer.close(resolve));}
});
