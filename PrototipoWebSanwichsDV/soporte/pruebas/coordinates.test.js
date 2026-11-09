// Comprueba el cálculo de distancia y el uso de coordenadas con datos de prueba.
process.env.GEOCODING_PROVIDER='coordinates';
import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { connectDatabase } from '../../backend/db.js';
import { createApp } from '../../backend/app.js';
import { seed,stableId } from '../../scripts/seed.js';
import { hashPassword } from '../../backend/lib/security.js';
import { config } from '../../backend/config.js';
import { distanceKm } from '../../backend/domain/locations.js';
import { deliveryCoordinates } from '../../backend/lib/validation.js';
import { adapters as defaultAdapters } from '../../backend/integrations/adapters.js';

const database=`sandwichdv_coordinates_test_${randomUUID().replaceAll('-','')}`,password='Only-Coordinates-Test-2026!';
const branchId=stableId('branch:recoleta'),productId=stableId('html:3');
let db,rawDb,client,app,branches,user,other,agent,csrf,apiCalls,passwordHash,previous;
const point=(km=0)=>({latitude:-33.42761+(km/6371)*180/Math.PI,longitude:-70.6467278,confirmed:true,source:'manual'});
const address=coordinates=>({street:'Calle de prueba 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana de Santiago',...(coordinates?{coordinates}:{})});
before(async()=>{
  previous={url:process.env.GEOCODING_ADAPTER_URL,token:process.env.GEOCODING_ADAPTER_TOKEN};delete process.env.GEOCODING_ADAPTER_URL;delete process.env.GEOCODING_ADAPTER_TOKEN;
  ({db,rawDb,client}=await connectDatabase(database));await seed(db);branches=await db.collection('branches').find({}).toArray();passwordHash=await hashPassword(password);
});
beforeEach(async()=>{
  for(const name of ['users','clients','sessions','quotes','orders','stockReservations','idempotency','branches']) await db.collection(name).deleteMany({});
  for(const branch of branches) await db.collection('branches').insertOne(branch);
  user={_id:new ObjectId(),name:'Cliente de prueba',email:'coordinates@example.test',passwordHash,role:'client',active:true,emailVerified:true,activationStatus:'ready'};
  other={...user,_id:new ObjectId(),email:'other-coordinate@example.test'};
  await db.collection('users').insertOne(user);await db.collection('users').insertOne(other);
  await db.collection('clients').insertOne({_id:user._id,run:'11111111-1',phone:'+56912345678',address:address(point(1))});
  await db.collection('clients').insertOne({_id:other._id,run:'22222222-2',phone:'+56912345679',address:address(point(2))});
  apiCalls=0;app=createApp({db,client,rateLimits:false,adapters:{...defaultAdapters,geocode:value=>{apiCalls++;return defaultAdapters.geocode(value);}}});
  agent=request.agent(app);const initial=(await agent.get('/api/v1/session')).body.data;
  const login=await agent.post('/api/v1/session').set('Origin',config.origin).set('X-CSRF-Token',initial.csrfToken).send({email:user.email,password}).expect(200);csrf=login.body.data.csrfToken;
});
after(async()=>{if(db && /^sandwichdv_coordinates_test_[a-f\d]{32}$/.test(db.databaseName)) await db.dropDatabase();await client?.close();for(const [key,value] of [['GEOCODING_ADAPTER_URL',previous.url],['GEOCODING_ADAPTER_TOKEN',previous.token]]) if(value===undefined) delete process.env[key];else process.env[key]=value;});
const post=(path,body,key)=>{let call=agent.post('/api/v1'+path).set('Origin',config.origin).set('X-CSRF-Token',csrf);if(key) call=call.set('Idempotency-Key',key);return call.send(body);};
const quote=(extra={})=>post('/order-quotes',{items:[{productId:productId.toHexString(),quantity:1}],deliveryMethod:'delivery',addressSource:'account',branchId:branchId.toHexString(),...extra});

test('Coordenadas: Haversine mide cero, 3 km y antipodas sin valores no finitos',()=>{
  assert.equal(distanceKm(point(),point()),0);assert.ok(Math.abs(distanceKm(point(),point(3))-3)<1e-9);
  assert.ok(Number.isFinite(distanceKm({latitude:90,longitude:0},{latitude:-90,longitude:180})));
});
test('Coordenadas: perfil guarda el punto propio cifrado, sin modificar otro cliente',async()=>{
  const updated=address({...point(.5),source:'device',accuracyMeters:15});
  const response=await agent.put('/api/v1/me/profile').set('Origin',config.origin).set('X-CSRF-Token',csrf).send({name:user.name,address:updated}).expect(200);
  assert.equal(response.body.data.user.address.coordinates.latitude,updated.coordinates.latitude);
  const raw=await rawDb.collection('clients').findOne({_id:user._id});assert.equal(raw.address._protected,1);
  assert.equal((await db.collection('clients').findOne({_id:other._id})).address.coordinates.latitude,point(2).latitude);
  assert.equal((await agent.get('/api/v1/session')).body.data.user.address.coordinates.confirmed,true);
});
test('Coordenadas: cuenta guardada cotiza gratis desde el local elegido sin geocodificador',async()=>{
  const response=await quote().expect(200);assert.equal(apiCalls,0);assert.equal(response.body.data.delivery.fee,0);assert.equal(response.body.data.delivery.distanceKm,1);assert.equal(response.body.data.delivery.branchId,branchId.toHexString());assert.equal(response.body.data.delivery.locationBasis,'customer_coordinates');
});
test('Coordenadas: límite de 3 km se comprueba antes del redondeo',async()=>{
  for(const [km,status] of [[2.9999,200],[3,200],[3.0001,422]]) {
    const response=await quote({addressSource:'custom',deliveryAddress:address(point(km))});assert.equal(response.status,status,JSON.stringify(response.body));
    if(status===422) assert.equal(response.body.error.code,'OUTSIDE_DELIVERY_AREA');
  }
  assert.equal(apiCalls,0);
});
test('Coordenadas: un local fuera de radio no se sustituye silenciosamente por otro',async()=>{
  const response=await quote({branchId:stableId('branch:centro').toHexString(),addressSource:'custom',deliveryAddress:address(point(2.5))}).expect(422);
  assert.equal(response.body.error.code,'OUTSIDE_DELIVERY_AREA');
  await quote({addressSource:'custom',deliveryAddress:address(point(2.5))}).expect(200);
});
test('Coordenadas: local inactivo, sin delivery o inexistente se rechaza',async()=>{
  await db.collection('branches').updateOne({_id:branchId},{$set:{deliveryEnabled:false}});await quote().expect(422);
  await db.collection('branches').updateOne({_id:branchId},{$set:{deliveryEnabled:true,active:false}});await quote().expect(422);
  await quote({branchId:new ObjectId().toHexString()}).expect(422);
});
test('Coordenadas: datos inválidos o no confirmados nunca producen una cotización',async()=>{
  for(const coordinates of [{...point(),latitude:91},{...point(),longitude:-181},{...point(),latitude:'-33.4'},{...point(),confirmed:false},{...point(),covered:true}]) {
    await quote({addressSource:'custom',deliveryAddress:address(coordinates)}).expect(422);
  }
  assert.equal(deliveryCoordinates.safeParse({...point(),latitude:NaN}).success,false);assert.equal(deliveryCoordinates.safeParse({...point(),longitude:Infinity}).success,false);
  assert.equal(await db.collection('quotes').countDocuments(),0);assert.equal(apiCalls,0);
});
test('Coordenadas: dirección antigua sin punto solicita completarlo y conserva retiro',async()=>{
  await db.collection('clients').updateOne({_id:user._id},{$set:{address:address()}});
  const response=await quote().expect(422);assert.equal(response.body.error.code,'DELIVERY_LOCATION_REQUIRED');
  await quote({deliveryMethod:'pickup',addressSource:undefined}).expect(200);
});
test('Coordenadas: cambiar la dirección borra el punto anterior si no se confirma otro',async()=>{
  await agent.put('/api/v1/me/profile').set('Origin',config.origin).set('X-CSRF-Token',csrf).send({name:user.name,address:{...address(),street:'Otra calle 456'}}).expect(200);
  assert.equal((await db.collection('clients').findOne({_id:user._id})).address.coordinates,undefined);await quote().expect(422);
});
test('Coordenadas: no se aceptan distancias enviadas por el cliente ni puntos para otra cuenta',async()=>{
  await quote({distanceKm:0,covered:true}).expect(422);
  await quote({deliveryAddress:address(point())}).expect(422);
  await request(app).put('/api/v1/me/profile').send({name:'Sin acceso',address:address(point())}).expect(401);
});
test('Coordenadas: pedido revalida el punto guardado y cifra la ubicación en su historial',async()=>{
  const response=await quote().expect(200);const quoteId=response.body.data.quoteId;
  await db.collection('clients').updateOne({_id:user._id},{$set:{address:address(point(1.2))}});
  const changed=await post('/orders',{quoteId},randomUUID()).expect(409);assert.equal(changed.body.error.code,'QUOTE_CHANGED');
  const fresh=await quote().expect(200);const saved=await post('/orders',{quoteId:fresh.body.data.quoteId},randomUUID()).expect(201);
  const raw=await rawDb.collection('orders').findOne({_id:new ObjectId(saved.body.data.order.id)});assert.equal(raw.delivery.coordinates._protected,1);assert.equal(raw.delivery.address._protected,1);assert.equal(apiCalls,0);
});
test('Coordenadas: configuración del local nunca amplía el máximo de 3 km',async()=>{
  await db.collection('branches').updateOne({_id:branchId},{$set:{deliveryRadiusKm:10}});
  await quote({addressSource:'custom',deliveryAddress:address(point(3.1))}).expect(422);
  await db.collection('branches').updateOne({_id:branchId},{$unset:{latitude:''}});
  const invalid=await quote().expect(503);assert.equal(invalid.body.error.code,'BRANCH_LOCATION_UNAVAILABLE');
});
