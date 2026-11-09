// Comprueba las direcciones, la cobertura y los límites de consultas con respuestas simuladas.
import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {ObjectId} from 'mongodb';
import request from 'supertest';
import {connectDatabase,createIndexes} from '../../backend/db.js';
import {createApp} from '../../backend/app.js';
import {config} from '../../backend/config.js';
import {seed,stableId} from '../../scripts/seed.js';
import {hashPassword} from '../../backend/lib/security.js';
import {searchGeoapify} from '../../backend/geocoding/geoapify.js';
import {validateAddress,verifiedLocation} from '../../backend/geocoding/service.js';
import {deliveryLocation} from '../../backend/domain/locations.js';
import {systemEnvironment} from '../../backend/integration/environment.js';
import {serviceScope,scopeAllowed} from '../../backend/integration/credentials.js';
const database=`sandwichdv_geocoding_test_${randomUUID().replaceAll('-','')}`;
const address={street:'Avenida Recoleta 450',commune:'Recoleta',province:'Santiago',region:'Metropolitana de Santiago'};
const candidate={latitude:-33.42761,longitude:-70.6467278,label:'Avenida Recoleta 450, Recoleta, Chile',confidence:1};
const providerResult={lat:candidate.latitude,lon:candidate.longitude,formatted:candidate.label,country_code:'cl',street:'Avenida Recoleta',housenumber:'450',city:'Recoleta',county:'Provincia de Santiago',state:'Región Metropolitana de Santiago',result_type:'building',rank:{confidence:1,confidence_building_level:1,match_type:'full_match'}};
let db,rawDb,client,user,other,ctx,calls,app,agent,csrf,previous;
const keys=['GEOCODING_PROVIDER','GEOAPIFY_API_KEY','GEOAPIFY_DAILY_LIMIT','INTEGRATION_ENCRYPTION_KEY'];
before(async()=>{
  previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  process.env.GEOCODING_PROVIDER='geoapify';process.env.GEOAPIFY_API_KEY='a'.repeat(32);process.env.INTEGRATION_ENCRYPTION_KEY=randomBytes(32).toString('hex');
  ({db,rawDb,client}=await connectDatabase(database));await createIndexes(db);await seed(db);
  const password='Geoapify-Only-Test-2026!',passwordHash=await hashPassword(password);
  user={_id:new ObjectId(),name:'Prueba geográfica',email:'geo@example.test',passwordHash,role:'client',active:true,emailVerified:true,activationStatus:'ready'};
  other={...user,_id:new ObjectId(),email:'other-geo@example.test'};await db.collection('users').insertMany([user,other]);
  await db.collection('clients').insertMany([{_id:user._id,run:'11111111-1',phone:'+56912345678',address},{_id:other._id,run:'22222222-2',phone:'+56912345679',address}]);
  ctx={db,client,user,req:{body:{address}},adapters:{searchAddress:async()=>{calls++;return [candidate];}}};
  app=createApp({db,client,adapters:ctx.adapters,rateLimits:false});agent=request.agent(app);
  const initial=(await agent.get('/api/v1/session')).body.data;
  const login=await agent.post('/api/v1/session').set('Origin',config.origin).set('X-CSRF-Token',initial.csrfToken).send({email:user.email,password}).expect(200);csrf=login.body.data.csrfToken;
});
beforeEach(async()=>{
  for(const name of ['geocodingCache','geocodingUsage','addressValidations','quotes','orders','stockReservations','idempotency']) await db.collection(name).deleteMany({});
  await db.collection('clients').updateOne({_id:user._id},{$set:{address}});calls=0;ctx.locations=undefined;process.env.GEOAPIFY_DAILY_LIMIT='200';
});
after(async()=>{if(db && /^sandwichdv_geocoding_test_[a-f\d]{32}$/.test(db.databaseName))await db.dropDatabase();await client?.close();for(const key of keys) if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];});
const search=async(value=address)=>validateAddress({...ctx,req:{body:{address:value}}});
const proof=async()=>({...address,...(await search()).data.candidates[0],validationConfirmed:true});
const publicAddress=value=>{const {label,expiresAt,...rest}=value;return {...rest,validationLabel:label};};
const mutate=(method,path,body,key)=>{let req=agent[method]('/api/v1'+path).set('Origin',config.origin).set('X-CSRF-Token',csrf);if(key)req=req.set('Idempotency-Key',key);return req.send(body);};
const quote=value=>mutate('post','/order-quotes',{items:[{productId:stableId('html:3').toHexString(),quantity:1}],deliveryMethod:'delivery',addressSource:'custom',deliveryAddress:value,branchId:stableId('branch:recoleta').toHexString()});

test('Geoapify: petición de servidor limitada a Chile sin datos de contacto ni instrucciones',async()=>{
  let seen;const found=await searchGeoapify({...address,apartment:'999',notes:'No transmitir esta instrucción',email:'private@example.test'},{fetcher:async(url,options)=>{seen=url;assert.equal(options.redirect,'error');return Response.json({results:[providerResult]});}});
  assert.equal(found[0].latitude,candidate.latitude);assert.equal(seen.hostname,'api.geoapify.com');assert.equal(seen.searchParams.get('filter'),'countrycode:cl');assert.equal(seen.searchParams.get('limit'),'5');assert.ok(!seen.search.includes('999'));assert.ok(!seen.search.includes('private'));assert.ok(!seen.search.includes('instrucci'));
});
test('Geoapify: rechaza centros de comuna, otra comuna, otro país, número incorrecto y baja precisión',async()=>{
  for(const patch of [{result_type:'city'},{city:'Providencia'},{country_code:'ar'},{housenumber:'451'},{rank:{confidence:.7}},{rank:{confidence:1,match_type:'match_by_street'}}]) {
    await assert.rejects(searchGeoapify(address,{fetcher:async()=>Response.json({results:[{...providerResult,...patch}]})}),{code:'ADDRESS_NOT_FOUND'});
  }
});
test('Geoapify: fallos del proveedor nunca exponen su cuerpo, dirección o API key',async()=>{
  for(const [status,code] of [[401,'GEOCODING_AUTHENTICATION_FAILED'],[403,'GEOCODING_AUTHENTICATION_FAILED'],[429,'GEOCODING_PROVIDER_LIMIT'],[500,'GEOCODING_UNAVAILABLE']]) {
    await assert.rejects(searchGeoapify(address,{fetcher:async()=>new Response(process.env.GEOAPIFY_API_KEY,{status})}),error=>{assert.equal(error.code,code);assert.ok(!error.message.includes(process.env.GEOAPIFY_API_KEY));return true;});
  }
  await assert.rejects(searchGeoapify(address,{fetcher:async()=>{throw new Error(process.env.GEOAPIFY_API_KEY);}}),{code:'GEOCODING_UNAVAILABLE'});
  await assert.rejects(searchGeoapify(address,{fetcher:async()=>Response.json({results:[{lat:999}]})}),{code:'GEOCODING_INVALID_RESPONSE'});
});
test('Geoapify: búsquedas concurrentes y caché consumen un único intento externo',async()=>{
  const responses=await Promise.all([search(),search(),search()]);assert.equal(calls,1);assert.equal(new Set(responses.map(item=>item.data.candidates[0].validationId)).size,3);
  assert.equal((await search()).data.cached,true);assert.equal(calls,1);assert.equal((await db.collection('geocodingUsage').findOne({_id:'day:'+new Date().toISOString().slice(0,10)})).count,1);
  const cache=await rawDb.collection('geocodingCache').findOne({});assert.equal(cache.candidates._protected,1);
  const validation=await rawDb.collection('addressValidations').findOne({});assert.equal(validation.location._protected,1);assert.equal(validation.validationId,undefined);
});
test('Geoapify: límite diario persiste y admite resultados cacheados sin consumo',async()=>{
  process.env.GEOAPIFY_DAILY_LIMIT='1';await search();await assert.rejects(search({...address,street:'Avenida Recoleta 451'}),{code:'GEOCODING_DAILY_LIMIT'});assert.equal(calls,1);assert.equal((await search()).data.cached,true);
});
test('Geoapify: prueba de dirección ligada al usuario, al domicilio, a confirmación y vencimiento',async()=>{
  const saved=await proof();assert.equal((await verifiedLocation(db,saved,user._id)).latitude,candidate.latitude);
  for(const [value,owner] of [[saved,other._id],[{...saved,street:'Otra calle 450'},user._id],[{...saved,validationConfirmed:false},user._id],[{...saved,validationId:'b'.repeat(64)},user._id]])await assert.rejects(verifiedLocation(db,value,owner),{code:'ADDRESS_VALIDATION_REQUIRED'});
  await db.collection('addressValidations').updateMany({},{$set:{expiresAt:new Date(0)}});await assert.rejects(verifiedLocation(db,saved,user._id),{code:'ADDRESS_VALIDATION_REQUIRED'});
});
test('Geoapify: coordenadas manipuladas no sustituyen el resultado oficial y no hay fallback manual',async()=>{
  const value=await proof(),location=await deliveryLocation(ctx,{...value,coordinates:{latitude:0,longitude:0,source:'manual',confirmed:true}});assert.equal(location.latitude,candidate.latitude);
  await assert.rejects(deliveryLocation(ctx,{...address,coordinates:{...candidate,confirmed:true,source:'manual'}}),{code:'ADDRESS_VALIDATION_REQUIRED'});
});
test('Geoapify: HTTP exige sesión cliente y CSRF; guarda coordenadas oficiales en el perfil',async()=>{
  await request(app).post('/api/v1/address-validations').set('Origin',config.origin).send({address}).expect(401);
  await agent.post('/api/v1/address-validations').set('Origin',config.origin).send({address}).expect(403);
  const found=await mutate('post','/address-validations',{address}).expect(200);assert.equal(found.body.data.candidates[0].latitude,undefined);
  const value={...address,...found.body.data.candidates[0],validationConfirmed:true};delete value.label;delete value.expiresAt;
  const saved=await mutate('put','/me/profile',{name:user.name,address:{...value,coordinates:{latitude:0,longitude:0,confirmed:true,source:'manual'}}}).expect(200);
  assert.equal(saved.body.data.user.address.coordinates.latitude,candidate.latitude);assert.equal(saved.body.data.user.address.validationLabel,candidate.label);
  assert.equal((await rawDb.collection('clients').findOne({_id:user._id})).address._protected,1);
});
test('Geoapify: cotización y registro usan punto oficial sin volver a consultar la API',async()=>{
  const value=publicAddress(await proof()),quoted=await quote({...value,coordinates:{latitude:0,longitude:0,source:'manual',confirmed:true}}).expect(200);
  assert.equal(quoted.body.data.delivery.locationBasis,'geoapify');assert.equal(quoted.body.data.delivery.distanceKm,0);assert.equal(calls,1);
  const order=await mutate('post','/orders',{quoteId:quoted.body.data.quoteId},randomUUID()).expect(201);
  assert.ok(order.body.data.order.id);assert.equal(calls,1);
  const stored=await db.collection('orders').findOne({_id:new ObjectId(order.body.data.order.id)});assert.equal(stored.delivery.address.coordinates.latitude,candidate.latitude);
});
test('Geoapify: cambiar domicilio después de validar no genera cotización',async()=>{
  const value=publicAddress(await proof());await quote({...value,commune:'Providencia'}).expect(422);assert.equal(await db.collection('quotes').countDocuments(),0);
});
test('Geoapify: la clave solo llega a clientes; pedidos recibe únicamente el modo y contrato privado',()=>{
  const source={GEOAPIFY_API_KEY:'test-key',GEOAPIFY_DAILY_LIMIT:'200',GEOCODING_PROVIDER:'geoapify',INTEGRATION_ENCRYPTION_KEY:'private-key'};
  assert.equal(systemEnvironment('clients',source).GEOAPIFY_API_KEY,'test-key');
  for(const role of ['entry','inventory','orders','payments','dispatch','billing','storage','graphql','reporting'])assert.equal(systemEnvironment(role,source).GEOAPIFY_API_KEY,undefined);
  assert.equal(systemEnvironment('orders',source).GEOCODING_PROVIDER,'geoapify');assert.equal(systemEnvironment('orders',source).INTEGRATION_ENCRYPTION_KEY,undefined);
  assert.equal(serviceScope('clients','/internal/address-location'),'geocoding:resolve');assert.equal(scopeAllowed('orders','clients','geocoding:resolve'),true);assert.equal(scopeAllowed('entry','clients','geocoding:resolve'),false);
});

test('Geoapify: consultas simultáneas de direcciones distintas no sobrepasan el tope',async()=>{
  process.env.GEOAPIFY_DAILY_LIMIT='1';
  const outcomes=await Promise.allSettled([450,451,452].map(number=>search({...address,street:'Avenida Recoleta '+number})));
  assert.equal(outcomes.filter(item=>item.status==='fulfilled').length,1);assert.equal(calls,1);
  for(const item of outcomes.filter(item=>item.status==='rejected'))assert.equal(item.reason.code,'GEOCODING_DAILY_LIMIT');
  assert.equal((await db.collection('geocodingUsage').findOne({_id:'day:'+new Date().toISOString().slice(0,10)})).count,1);
});
test('Geoapify: ausencia de clave no invoca el proveedor ni altera el perfil',async()=>{
  const key=process.env.GEOAPIFY_API_KEY;delete process.env.GEOAPIFY_API_KEY;
  try {await assert.rejects(search(),{code:'GEOCODING_NOT_CONFIGURED'});assert.equal(calls,0);assert.equal(await db.collection('addressValidations').countDocuments(),0);}
  finally {process.env.GEOAPIFY_API_KEY=key;}
});
