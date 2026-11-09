// Comprueba los permisos y las validaciones antes de reenviar las solicitudes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { SecretProvider } from '../../backend/gateway/secret-provider.js';
import { ApiGateway } from '../../backend/gateway/api-gateway.js';
import { RateLimitPolicy } from '../../backend/gateway/policies.js';
import { Schema } from '../../backend/gateway/schema.js';
import { withPolicies } from '../../backend/access/policies.js';

const secrets=()=>new SecretProvider(Object.fromEntries(['session','csrf','context'].map(name=>[name,randomBytes(32).toString('hex')])));
test('M5: firma de sesión, vencimiento y CSRF ligado a una sola sesión',()=>{
  const provider=secrets(),sid=randomBytes(32).toString('hex'),cookie=provider.signSession(sid,new Date(Date.now()+60000));
  assert.deepEqual(provider.readSession(cookie),{sid,legacy:false});
  assert.equal(provider.readSession(cookie,Date.now()+120000),null);
  assert.equal(provider.readSession(cookie.slice(0,-1)+(cookie.endsWith('a')?'b':'a')),null);
  assert.equal(provider.readSession(cookie.slice(0,-43)+'é'.repeat(43)),null);
  const csrf=provider.csrfToken(sid);
  assert.ok(provider.verifyCsrf(csrf,sid)); assert.equal(provider.verifyCsrf(csrf,randomBytes(32).toString('hex')),false);
  assert.equal(provider.verifyCsrf(csrf+'a',sid),false);
  assert.deepEqual(provider.readSession(sid),{sid,legacy:true});
  assert.equal(JSON.stringify(provider),'{}');
});

test('M5: contexto firmado vincula identidad, destino, método, cuerpo, cookie y vencimiento',()=>{
  const provider=secrets(),body={price:6500},user={id:'507f1f77bcf86cd799439011',role:'administrator'},requestId=randomUUID();
  const headers=provider.contextHeaders({target:'inventory',method:'POST',pathname:'/api/v1/products',body:JSON.stringify(body),cookie:'sid=test-cookie',user,requestId});
  const source={...Object.fromEntries(Object.entries(headers).map(([key,value])=>[key.toLowerCase(),value])),cookie:'sid=test-cookie'};
  const req={method:'POST',originalUrl:'/api/v1/products',body,get:name=>source[name.toLowerCase()]};
  assert.equal(provider.verifyContext(req,'inventory').userId,user.id);
  assert.throws(()=>provider.verifyContext(req,'orders'),{status:401});
  assert.throws(()=>provider.verifyContext(req,'inventory',Date.now()+60000),{status:401});
  for (const mutation of [()=>{req.method='PUT';},()=>{req.originalUrl='/api/v1/users';},()=>{req.body={price:1};},()=>{source.cookie='sid=other';},()=>{source['x-user-role']='owner';}]) {
    const saved={method:req.method,originalUrl:req.originalUrl,body:req.body,cookie:source.cookie,role:source['x-user-role']};
    mutation(); assert.throws(()=>provider.verifyContext(req,'inventory'),{status:401});
    Object.assign(req,{method:saved.method,originalUrl:saved.originalUrl,body:saved.body}); source.cookie=saved.cookie; source['x-user-role']=saved.role;
  }
});

test('M5: rutas específicas preceden parámetros y cada ruta tiene destino y políticas',async()=>{
  const app=express(),provider=secrets();
  const forward=(service,req,res)=>res.json({service}); forward.context=async()=>({user:null,session:null});
  const gateway=new ApiGateway({operations:withPolicies([['S01','get','/items/:id',()=>{}],['C01','get','/items/special',()=>{}]]),forward,secretProvider:async()=>provider});
  gateway.install(app);
  assert.equal((await request(app).get('/api/v1/items/special').expect(200)).body.service,'C01');
  assert.equal(gateway.routes.length,2); assert.ok(gateway.routes.every(route=>route.target.system==='inventory' && route.policies.length===3));
  assert.throws(()=>new ApiGateway({operations:[],forward}),{code:'GATEWAY_ROUTES_REQUIRED'});
});

test('M5: elimina cabeceras de identidad aportadas por navegador y conserva datos de transporte',()=>{
  const req={headers:{'x-user-id':'forged','x-user-role':'administrator','x-client-id':'forged','x-sandwich-context':'forged','x-sandwich-service-key':'forged','x-request-id':'forged',cookie:'sid=own','content-type':'application/json'}};
  ApiGateway.stripUntrustedIdentity(req);
  assert.deepEqual(req.headers,{cookie:'sid=own','content-type':'application/json'});
});

test('M5: límite estricto rechaza la undécima solicitud con espera',async()=>{
  const app=express(),policy=new RateLimitPolicy({limit:10}); app.use((req,res,next)=>policy.apply({req,res}).then(()=>next(),next)); app.post('/session',(req,res)=>res.sendStatus(204));
  app.use((error,req,res,next)=>res.status(error.status).json({error:{code:error.code}}));
  for (let index=0;index<10;index++) await request(app).post('/session').expect(204);
  const limited=await request(app).post('/session').expect(429); assert.equal(limited.headers['retry-after'],'60'); assert.equal(limited.body.error.code,'RATE_LIMITED');
});

test('M5: clasificación distingue perfil propio, catálogo administrativo y variante técnica de boletas',()=>{
  const forward=()=>{}; forward.context=async()=>({user:null,session:null});
  const gateway=new ApiGateway({operations:withPolicies([['S01','get','/products',()=>{}],['A01','put','/me/profile',()=>{}],['S14','post','/sales/:saleId/receipt',()=>{}],['S12','post','/internal/email-validations',()=>{}]]),forward});
  const route=id=>gateway.routes.find(item=>item.service===id);
  assert.equal(route('S01').category,'anonymous'); assert.equal(route('S01').categoryFor({query:{scope:'admin'}}),'administrative');
  assert.equal(route('A01').category,'authenticated'); assert.equal(route('S12').category,'internal');
  assert.equal(route('S14').category,'administrative'); assert.equal(route('S14').categoryFor({get:()=> 'Bearer technical'}),'internal');
});

test('M5: esquema privado admite consultas tipadas y limita introspección, ciclos y amplitud',()=>{
  const schema=new Schema();
  assert.ok(schema.prepare('query($id: ID!){ catalog(limit: 2){data{id name}} order(orderId: $id){id status} }'));
  for (const query of ['{__schema{types{name}}}','{catalog{data{passwordHash}}}','mutation{createUser}','{catalog{...Cycle}} fragment Cycle on CatalogResult { ...Cycle }']) assert.throws(()=>schema.prepare(query));
  const aliases=Array.from({length:9},(_,index)=>`a${index}:catalog{meta{total}}`).join(' ');
  assert.throws(()=>schema.prepare('{'+aliases+'}'),{code:'GRAPHQL_COST_LIMIT'});
});
