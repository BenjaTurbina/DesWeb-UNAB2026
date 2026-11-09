import { createHmac, randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { parse, address as addressSchema } from '../lib/validation.js';
import { ensure, result, ApiError } from '../lib/errors.js';
import { transaction } from '../db.js';
import { hash } from '../lib/security.js';
import { searchGeoapify, addressKey, geoapifyConfigured } from './geoapify.js';

const day=86400000,pending=new Map();
export const searchInput=addressSchema.pick({street:true,commune:true,province:true,region:true});
function cacheKey(address) {
  const key=process.env.INTEGRATION_ENCRYPTION_KEY || '';
  ensure(/^[a-f\d]{64}$/i.test(key),503,'GEOCODING_NOT_CONFIGURED','Falta preparar la configuración privada de direcciones.');
  return createHmac('sha256',Buffer.from(key,'hex')).update(addressKey(address)).digest('hex');
}
// Cuenta las consultas del día y evita que varias solicitudes superen el límite configurado.
async function reserveCredit(ctx) {
  const limit=Number(process.env.GEOAPIFY_DAILY_LIMIT || 200);
  ensure(Number.isInteger(limit) && limit>=1 && limit<=3000,503,'GEOCODING_NOT_CONFIGURED','El límite diario de consultas no es válido.');
  for(let attempt=0;attempt<8;attempt++) {
    let outcome;
    try {outcome=await transaction(ctx,async session=>{
      const now=new Date(),bucket='day:'+now.toISOString().slice(0,10);
      const rate=await ctx.db.collection('geocodingUsage').findOne({_id:'rate'},{session});
      if(rate?.nextAllowedAt>now) return {wait:Math.min(250,rate.nextAllowedAt-now)};
      const usage=await ctx.db.collection('geocodingUsage').findOne({_id:bucket},{session});
      ensure((usage?.count || 0)<limit,429,'GEOCODING_DAILY_LIMIT','Se alcanzó el límite diario de consultas de direcciones del proyecto. Puedes usar una dirección ya validada o volver a intentarlo más tarde.');
      await ctx.db.collection('geocodingUsage').updateOne({_id:bucket},{$inc:{count:1},$set:{expiresAt:new Date(now.getTime()+3*day)}},{session,upsert:true});
      await ctx.db.collection('geocodingUsage').updateOne({_id:'rate'},{$set:{nextAllowedAt:new Date(now.getTime()+250)}},{session,upsert:true});
      return {reserved:true};
    });} catch(error) {if(error.code===11000 && attempt<7) continue;throw error;}
    if(outcome.reserved) return;
    await new Promise(resolve=>setTimeout(resolve,outcome.wait));
  }
  throw new ApiError(429,'GEOCODING_BUSY','Hay varias consultas de direcciones en curso. Espera un momento.');
}
// Reutiliza las direcciones consultadas para no consumir otra consulta del proveedor.
async function cachedSearch(ctx,address,key) {
  const cached=await ctx.db.collection('geocodingCache').findOne({_id:key,expiresAt:{$gt:new Date()}});
  if(cached) return {candidates:cached.candidates,cached:true};
  await reserveCredit(ctx);
  const candidates=await (ctx.adapters?.searchAddress || searchGeoapify)(address);
  await ctx.db.collection('geocodingCache').updateOne({_id:key},{$set:{candidates,expiresAt:new Date(Date.now()+30*day)}},{upsert:true});
  return {candidates,cached:false};
}
export async function validateAddress(ctx) {
  const address=parse(z.strictObject({address:searchInput}),ctx.req.body).address;
  ensure(geoapifyConfigured(),503,'GEOCODING_NOT_CONFIGURED','Falta configurar Geoapify. La cuenta del cliente puede guardarse, pero el delivery requiere validar su dirección.');
  const key=cacheKey(address),flight=`${ctx.db.databaseName}:${key}`;
  if(!pending.has(flight)) pending.set(flight,cachedSearch(ctx,address,key).finally(()=>pending.delete(flight)));
  const found=await pending.get(flight),candidates=[];
  for(const candidate of found.candidates) {
    const value=randomBytes(32).toString('hex'),expiresAt=new Date(Date.now()+90*day);
    await ctx.db.collection('addressValidations').insertOne({_id:new ObjectId(),tokenHash:hash(value),userId:ctx.user._id,addressKey:key,location:candidate,expiresAt,createdAt:new Date()});
    candidates.push({validationId:value,label:candidate.label,expiresAt});
  }
  return result({candidates,cached:found.cached,attribution:'Geoapify · © OpenStreetMap contributors'});
}
// Comprueba que la validación siga vigente y pertenezca al usuario y a la misma dirección.
export async function verifiedLocation(db,address,userId,session) {
  ensure(address.validationConfirmed===true,422,'ADDRESS_VALIDATION_REQUIRED','Confirma que el resultado encontrado corresponde a tu dirección de entrega.');
  ensure(typeof address.validationId==='string' && /^[a-f\d]{64}$/.test(address.validationId),422,'ADDRESS_VALIDATION_REQUIRED','Pulsa Validar dirección y confirma el resultado antes de usar el delivery.');
  const record=await db.collection('addressValidations').findOne({tokenHash:hash(address.validationId),userId,expiresAt:{$gt:new Date()}},{session});
  ensure(record && record.addressKey===cacheKey(address),422,'ADDRESS_VALIDATION_REQUIRED','La dirección cambió o su validación venció. Vuelve a validarla.');
  return {...record.location,basis:'geoapify',source:'geoapify',confirmed:true};
}
