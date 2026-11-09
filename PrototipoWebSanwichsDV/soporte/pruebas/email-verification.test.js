// Comprueba el envío simulado de códigos, sus reintentos y la activación del cliente.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import request from 'supertest';
import { connectDatabase, createIndexes } from '../../backend/db.js';
import { createApp } from '../../backend/app.js';
import { config } from '../../backend/config.js';
import { workJob } from '../../backend/systems/worker.js';
import { hash, hashPassword } from '../../backend/lib/security.js';

const database=`sandwichdv_email_test_${randomUUID().replaceAll('-','')}`,password='Only-Email-Verification-Test-2026!';
let db,client,app,messages,sendFailure,duringSend,passwordHash,previous;
const env={EMAIL_PROVIDER:'gmail',SMTP_USER:'sandwichdv.sender@gmail.com',SMTP_APP_PASSWORD:'abcdefghijklmnop',ACCOUNT_EMAIL_DELIVERY_ENABLED:'true',INTEGRATION_DELIVERY_ENABLED:'false',INTEGRATION_ENCRYPTION_KEY:randomBytes(32).toString('hex')};
const adapters={validateEmail:async()=>({result:'unknown',exists:null,active:null}),sendEmail:async data=>{
  messages.push(data);if(duringSend) await duringSend();
  if(sendFailure) throw Object.assign(new Error('Error interno del proveedor que no debe exponerse'),{status:503,code:'EMAIL_DELIVERY_PENDING'});
  return {status:'sent',providerMessageId:'fake-message-id'};
}};
before(async()=>{previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));Object.assign(process.env,env);({db,client}=await connectDatabase(database));await createIndexes(db);passwordHash=await hashPassword(password);});
beforeEach(async()=>{for(const name of ['users','clients','sessions','emailValidations','jobs','accountChallenges','emailVerificationRequests']) await db.collection(name).deleteMany({});messages=[];sendFailure=false;duringSend=null;Object.assign(process.env,env);app=createApp({db,client,adapters,rateLimits:false});});
after(async()=>{if(db && /^sandwichdv_email_test_[a-f\d]{32}$/.test(db.databaseName)) await db.dropDatabase();await client?.close();for(const [key,value] of Object.entries(previous)) if(value===undefined) delete process.env[key];else process.env[key]=value;});
async function register() {
  const agent=request.agent(app),session=(await agent.get('/api/v1/session')).body.data;
  const post=(path,body)=>agent.post('/api/v1'+path).set('Origin',config.origin).set('X-CSRF-Token',session.csrfToken).send(body);
  const input={run:'11111111-1',name:'Cliente de prueba',birthDate:'2000-01-01',sex:'not_specified',email:'pending@example.test',password,phone:'912345678',address:{street:'Calle de prueba 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana'}};
  const response=await post('/clients',input).expect(201);
  const verification=response.body.data.verification,base='/email-verification-requests/'+verification.requestId;
  return {agent,post,input,verification,base,user:await db.collection('users').findOne({email:input.email})};
}
const work=()=>workJob({db,client,system:'clients',adapters},'verify_email');
const code=()=>messages.at(-1).text.match(/\b\d{6}\b/)[0];
const age=()=>db.collection('emailVerificationRequests').updateMany({},{$set:{lastRequestedAt:new Date(Date.now()-61000)}});

test('Correo: configuración pendiente conserva la cuenta y nunca afirma envío confirmado',async()=>{
  process.env.ACCOUNT_EMAIL_DELIVERY_ENABLED='false';const guest=await register();await work();
  assert.equal(guest.verification.deliveryStatus,'waiting_configuration');assert.equal(messages.length,0);
  assert.equal((await db.collection('jobs').findOne({type:'verify_email'})).status,'waiting_configuration');
  assert.equal((await guest.agent.get('/api/v1'+guest.base)).body.data.deliveryStatus,'waiting_configuration');
  await guest.post('/session',{email:guest.input.email,password}).expect(403);
  assert.equal((await db.collection('users').findOne({_id:guest.user._id})).emailVerified,false);
});
test('Correo: código aceptado activa al cliente una sola vez y permite iniciar sesión',async()=>{
  const guest=await register();await work();assert.equal(messages.length,1);
  assert.equal(messages[0].to,guest.input.email);assert.equal((await guest.agent.get('/api/v1'+guest.base)).body.data.deliveryStatus,'sent');
  let record=await db.collection('emailVerificationRequests').findOne({_id:guest.user._id});
  assert.equal(record.encryptedCode,undefined);assert.notEqual(record.codeHash,hash(code()));assert.ok(!Object.values(record).includes(code()));
  const response=await guest.post(guest.base+'/confirmation',{code:code()}).expect(200);assert.equal(response.body.data.emailVerified,true);
  await guest.post(guest.base+'/confirmation',{code:code()}).expect(410);
  record=await db.collection('emailVerificationRequests').findOne({_id:guest.user._id});assert.equal(record.state,'verified');assert.equal(record.codeHash,undefined);
  assert.equal((await db.collection('users').findOne({_id:guest.user._id})).activationStatus,'ready');
  await guest.post('/session',{email:guest.input.email,password}).expect(200);
});
test('Correo: cinco errores concurrentes quedan persistidos y bloquean incluso el código correcto',async()=>{
  const guest=await register();await work();const wrong=String((Number(code())+1)%1000000).padStart(6,'0');
  const responses=await Promise.all(Array.from({length:5},()=>guest.post(guest.base+'/confirmation',{code:wrong})));
  assert.deepEqual(responses.map(value=>value.status).sort(),[422,422,422,422,429]);
  const record=await db.collection('emailVerificationRequests').findOne({_id:guest.user._id});assert.equal(record.attempts,5);assert.equal(record.state,'locked');
  await guest.post(guest.base+'/confirmation',{code:code()}).expect(429);
});
test('Correo: código vencido se rechaza; reenvío invalida el anterior y respeta la espera',async()=>{
  const guest=await register();await work();const previousCode=code();await guest.post(guest.base+'/resend',{}).expect(429);
  await db.collection('emailVerificationRequests').updateOne({_id:guest.user._id},{$set:{codeExpiresAt:new Date(Date.now()-1000)}});
  await guest.post(guest.base+'/confirmation',{code:previousCode}).expect(410);
  await age();await guest.post(guest.base+'/resend',{}).expect(202);await work();assert.notEqual(code(),previousCode);
  await guest.post(guest.base+'/confirmation',{code:previousCode}).expect(422);await guest.post(guest.base+'/confirmation',{code:code()}).expect(200);
});
test('Correo: límite horario no se evita solicitando generaciones nuevas',async()=>{
  const guest=await register();for(let n=0;n<4;n++) {await age();await guest.post(guest.base+'/resend',{}).expect(202);}
  await age();const rejected=await guest.post(guest.base+'/resend',{}).expect(429);assert.equal(rejected.body.error.code,'VERIFICATION_RATE_LIMIT');
});
test('Correo: fallo del proveedor no activa la cuenta y el reintento conserva el mismo código',async()=>{
  const guest=await register();sendFailure=true;await work();const previousCode=code(),key=messages[0].idempotencyKey;
  await guest.post(guest.base+'/confirmation',{code:previousCode}).expect(409);
  assert.equal((await guest.agent.get('/api/v1'+guest.base)).body.data.deliveryStatus,'retry');
  sendFailure=false;await db.collection('jobs').updateOne({type:'verify_email'},{$set:{nextAttemptAt:new Date(0)}});await work();
  assert.equal(code(),previousCode);assert.equal(messages.at(-1).idempotencyKey,key);await guest.post(guest.base+'/confirmation',{code:code()}).expect(200);
});
test('Correo: confirmar simultáneamente no reutiliza el desafío',async()=>{
  const guest=await register();await work();const responses=await Promise.all([1,2].map(()=>guest.post(guest.base+'/confirmation',{code:code()})));
  assert.deepEqual(responses.map(value=>value.status).sort(),[200,410]);
});
test('Correo: un reenvío durante el envío anterior no pierde el nuevo trabajo',async()=>{
  const guest=await register();duringSend=async()=>{duringSend=null;await age();await guest.post(guest.base+'/resend',{}).expect(202);};
  await work();const job=await db.collection('jobs').findOne({type:'verify_email'});assert.equal(job.status,'queued');
  assert.equal((await guest.agent.get('/api/v1'+guest.base)).body.data.deliveryStatus,'queued');
  await work();assert.equal(messages.length,2);assert.equal((await db.collection('jobs').findOne({type:'verify_email'})).status,'completed');
  await guest.post(guest.base+'/confirmation',{code:code()}).expect(200);
});
test('Correo: CSRF inválido y código con formato incorrecto no consumen intentos',async()=>{
  const guest=await register();await work();
  await guest.agent.post('/api/v1'+guest.base+'/confirmation').send({code:code()}).expect(403);
  await guest.post(guest.base+'/confirmation',{code:'123'}).expect(422);
  assert.equal((await db.collection('emailVerificationRequests').findOne({_id:guest.user._id})).attempts,0);
});
test('Correo: una cuenta deshabilitada no se reactiva con el código',async()=>{
  const guest=await register();await work();await db.collection('users').updateOne({_id:guest.user._id},{$set:{active:false}});
  await guest.post(guest.base+'/confirmation',{code:code()}).expect(409);
  const user=await db.collection('users').findOne({_id:guest.user._id});assert.equal(user.active,false);assert.equal(user.emailVerified,false);
});
test('Correo: recuperar una solicitud requiere contraseña válida y no concede acceso a personal',async()=>{
  const guest=await register();await guest.post('/email-verification-requests',{email:guest.input.email,password:'Wrong-Password-2026!'}).expect(401);
  await age();await guest.post('/email-verification-requests',{email:guest.input.email,password}).expect(202);
  await db.collection('users').insertOne({email:'staff@example.test',name:'Personal',passwordHash,role:'administrator',active:true,emailVerified:false});
  await guest.post('/email-verification-requests',{email:'staff@example.test',password}).expect(409);
});

test('Correo: habilitar el remitente retoma trabajos vigentes sin esperar el backoff de configuración',async()=>{
  process.env.ACCOUNT_EMAIL_DELIVERY_ENABLED='false';const guest=await register();await work();
  assert.ok((await db.collection('jobs').findOne({type:'verify_email'})).nextAttemptAt>new Date());
  process.env.ACCOUNT_EMAIL_DELIVERY_ENABLED='true';await work();assert.equal(messages.length,1);
  await guest.post(guest.base+'/confirmation',{code:code()}).expect(200);
});
