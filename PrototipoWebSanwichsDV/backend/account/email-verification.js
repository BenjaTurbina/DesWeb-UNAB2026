import { randomInt, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { token, hash, verifyPassword } from '../lib/security.js';
import { encrypt, decrypt } from '../lib/encryption.js';
import { parse, email, password } from '../lib/validation.js';
import { ensure, result, ApiError } from '../lib/errors.js';
import { transaction } from '../db.js';
import { accountEmailEnabled, mailConfigured, sendEmail } from '../integrations/mail.js';

const handle=z.string().regex(/^[a-f\d]{64}$/);
const hour=3600000,minute=60000,codeLifetime=10*minute;
const pendingUser=user=>user?.role==='client' && user.active && !user.emailVerified;
function codeHash(request,code) {
  const key=process.env.INTEGRATION_ENCRYPTION_KEY || '';
  ensure(/^[a-f\d]{64}$/i.test(key),503,'INTEGRATION_NOT_CONFIGURED','Falta la clave privada de integraciones.');
  return createHmac('sha256',Buffer.from(key,'hex')).update(`${request._id}:${request.generation}:${code}`).digest('hex');
}
const responseFor=(requestId,request)=>({requestId,expiresAt:request.expiresAt,resendAt:new Date(request.lastRequestedAt.getTime()+minute),resendAfterSeconds:60,deliveryStatus:accountEmailEnabled() && mailConfigured()?'queued':'waiting_configuration'});

// Prepara la verificación y controla la espera entre envíos y el límite por hora.
export async function queueVerification(ctx,user,session,previousHandle) {
  ensure(pendingUser(user),409,'ACCOUNT_NOT_PENDING','La cuenta no tiene una verificación de correo pendiente.');
  const now=new Date(),previous=await ctx.db.collection('emailVerificationRequests').findOne({_id:user._id},{session});
  ensure(!previous || now-previous.lastRequestedAt>=minute,429,'VERIFICATION_COOLDOWN','Espera un minuto antes de solicitar otro código.');
  const sameWindow=previous && now-previous.windowStartedAt<hour;
  ensure(!sameWindow || previous.windowCount<5,429,'VERIFICATION_RATE_LIMIT','Alcanzaste el límite de cinco envíos por hora.');
  const requestId=previousHandle || token();
  const request={requestHash:hash(requestId),emailKey:hash(user.email),generation:randomBytes(16).toString('hex'),state:'pending',deliveryStatus:'queued',attempts:0,lastRequestedAt:now,windowStartedAt:sameWindow?previous.windowStartedAt:now,windowCount:sameWindow?previous.windowCount+1:1,expiresAt:new Date(now.getTime()+hour)};
  if(previous?.codeHash || previous?.previousCodeHash) {request.previousCodeHash=previous.codeHash || previous.previousCodeHash;request.previousGeneration=previous.codeHash?previous.generation:previous.previousGeneration;}
  await ctx.db.collection('emailVerificationRequests').updateOne({_id:user._id},{$set:request,$unset:{codeHash:'',encryptedCode:'',codeExpiresAt:'',sentAt:'',verifiedAt:'',lastError:''}},{upsert:true,session});
  await ctx.db.collection('jobs').updateOne({type:'verify_email',resourceId:user._id},{$set:{verificationMode:'code',generation:request.generation,status:'queued',attempts:0,createdAt:now,nextAttemptAt:now},$unset:{leaseUntil:'',lastError:'',completedAt:''}},{upsert:true,session});
  return responseFor(requestId,request);
}

export async function requestVerification(ctx) {
  const input=parse(z.strictObject({email,password}),ctx.req.body);
  const user=await ctx.db.collection('users').findOne({email:input.email});
  const valid=await verifyPassword(input.password,user?.passwordHash);
  ensure(valid && user,401,'INVALID_CREDENTIALS','Correo o contraseña incorrectos.');
  const request=await transaction(ctx,session=>queueVerification(ctx,user,session));
  return result({verification:request},202);
}
async function currentRequest(ctx,session) {
  const requestId=parse(handle,ctx.req.params.requestId,'path');
  const request=await ctx.db.collection('emailVerificationRequests').findOne({requestHash:hash(requestId)},{session});
  ensure(request && request.expiresAt>new Date(),410,'VERIFICATION_EXPIRED','La solicitud venció. Inicia sesión para solicitar otro código.');
  return {requestId,request};
}
export async function resendVerification(ctx) {
  parse(z.strictObject({}),ctx.req.body);
  const verification=await transaction(ctx,async session=>{
    const {requestId,request}=await currentRequest(ctx,session);
    ensure(request.state!=='verified',410,'VERIFICATION_USED','El correo ya fue verificado.');
    const user=await ctx.db.collection('users').findOne({_id:request._id},{session});
    ensure(user && hash(user.email)===request.emailKey,409,'ACCOUNT_CHANGED','La cuenta cambió después de esta solicitud.');
    return queueVerification(ctx,user,session,requestId);
  });
  return result({verification},202);
}
export async function verificationStatus(ctx) {
  const {request}=await currentRequest(ctx);
  let state=request.state;
  if(state==='pending' && request.codeExpiresAt && request.codeExpiresAt<=new Date()) state='expired';
  const deliveryStatus=state==='pending' && (!accountEmailEnabled() || !mailConfigured())?'waiting_configuration':request.deliveryStatus;
  return result({state,deliveryStatus,codeExpiresAt:request.codeExpiresAt || null,resendAt:new Date(request.lastRequestedAt.getTime()+minute),resendAfterSeconds:Math.max(0,Math.ceil((request.lastRequestedAt.getTime()+minute-Date.now())/1000))});
}
export async function confirmVerification(ctx) {
  const {code}=parse(z.strictObject({code:z.string().regex(/^\d{6}$/)}),ctx.req.body);
  // Se guarda el intento fallido antes de responder con el error para mantener el contador actualizado.
  const outcome=await transaction(ctx,async session=>{
    const {request}=await currentRequest(ctx,session);
    if(request.state==='verified') return {error:[410,'VERIFICATION_USED','El código ya fue utilizado.']};
    if(request.state==='locked' || request.attempts>=5) return {error:[429,'VERIFICATION_LOCKED','Se agotaron los intentos. Solicita otro código.']};
    if(!request.codeHash || request.deliveryStatus!=='sent') return {error:[409,'VERIFICATION_NOT_SENT','El envío todavía no fue confirmado.']};
    if(request.codeExpiresAt<=new Date()) return {error:[410,'VERIFICATION_EXPIRED','El código venció. Solicita uno nuevo.']};
    const expected=Buffer.from(request.codeHash,'hex'),actual=Buffer.from(codeHash(request,code),'hex');
    if(!timingSafeEqual(expected,actual)) {
      const attempts=request.attempts+1;
      await ctx.db.collection('emailVerificationRequests').updateOne({_id:request._id,generation:request.generation},{$set:{attempts,...(attempts>=5?{state:'locked'}:{})}},{session});
      return {error:[attempts>=5?429:422,attempts>=5?'VERIFICATION_LOCKED':'VERIFICATION_INVALID',attempts>=5?'Se agotaron los intentos. Solicita otro código.':'El código no es correcto.']};
    }
    const user=await ctx.db.collection('users').findOne({_id:request._id},{session});
    ensure(pendingUser(user) && hash(user.email)===request.emailKey,409,'ACCOUNT_CHANGED','La cuenta ya no admite esta verificación.');
    ensure(await ctx.db.collection('clients').findOne({_id:user._id},{session}),409,'CLIENT_PROFILE_MISSING','La cuenta no tiene un perfil de cliente.');
    await ctx.db.collection('users').updateOne({_id:user._id},{$set:{emailVerified:true,activationStatus:'ready',updatedAt:new Date()}},{session});
    await ctx.db.collection('emailVerificationRequests').updateOne({_id:user._id,generation:request.generation},{$set:{state:'verified',verifiedAt:new Date()},$unset:{codeHash:'',encryptedCode:'',previousCodeHash:'',previousGeneration:''}},{session});
    await ctx.db.collection('accountChallenges').updateMany({userId:user._id,purpose:'verify_email',status:'pending'},{$set:{status:'used',usedAt:new Date()},$unset:{encryptedToken:''}},{session});
    await ctx.db.collection('sessions').deleteMany({userId:user._id},{session});
    return {verified:true};
  });
  if(outcome.error) throw new ApiError(...outcome.error);
  return result({emailVerified:true,message:'Correo verificado. Ya puedes iniciar sesión.'});
}

// El trabajo de correo genera el código, lo envía y actualiza el resultado de la entrega.
export async function deliverVerificationCode(ctx,job) {
  let request=await ctx.db.collection('emailVerificationRequests').findOne({_id:job.resourceId,generation:job.generation});
  if(!request || request.state!=='pending' || request.deliveryStatus==='sent') return;
  ensure(request.expiresAt>new Date(),410,'CHALLENGE_EXPIRED','La solicitud de verificación venció.');
  ensure(accountEmailEnabled() && mailConfigured(),503,'INTEGRATION_NOT_CONFIGURED','El envío de correo está pendiente de configuración.');
  const user=await ctx.db.collection('users').findOne({_id:request._id});
  ensure(pendingUser(user) && hash(user.email)===request.emailKey,409,'ACCOUNT_CHANGED','La cuenta cambió después de esta solicitud.');
  if(!request.codeHash) {
    let code;
    do {code=String(randomInt(0,1000000)).padStart(6,'0');} while(request.previousCodeHash && request.previousCodeHash===codeHash({...request,generation:request.previousGeneration},code));
    const created=await ctx.db.collection('emailVerificationRequests').findOneAndUpdate({_id:request._id,generation:request.generation,state:'pending',codeHash:{$exists:false}},{$set:{codeHash:codeHash(request,code),encryptedCode:encrypt(code),codeExpiresAt:new Date(Date.now()+codeLifetime)}},{returnDocument:'after'});
    request=created || await ctx.db.collection('emailVerificationRequests').findOne({_id:request._id,generation:request.generation});
  }
  if(!request || request.state!=='pending' || request.deliveryStatus==='sent') return;
  ensure(request.codeExpiresAt>new Date(),410,'CHALLENGE_EXPIRED','El código venció antes de confirmar su entrega.');
  try {
    const sender=ctx.adapters?.sendEmail || sendEmail;
    const sent=await sender({to:user.email,subject:'Tu código de verificación de SandwichDV',text:`Tu código de verificación es: ${decrypt(request.encryptedCode)}\n\nEs válido por 10 minutos desde su generación y solo se puede usar una vez. Si solicitaste otro código, utiliza el más reciente. Si no solicitaste esta cuenta, ignora este mensaje.`,idempotencyKey:`verification:${request._id}:${request.generation}`});
    ensure(sent.status==='sent',502,'EMAIL_DELIVERY_PENDING','El proveedor no confirmó el envío.');
    await ctx.db.collection('emailVerificationRequests').updateOne({_id:request._id,generation:request.generation,state:'pending'},{$set:{deliveryStatus:'sent',sentAt:new Date()},$unset:{encryptedCode:'',lastError:''}});
  } catch(error) {
    await ctx.db.collection('emailVerificationRequests').updateOne({_id:request._id,generation:request.generation,state:'pending'},{$set:{deliveryStatus:'retry',lastError:typeof error.code==='string'?error.code:'EMAIL_DELIVERY_PENDING'}});
    throw error;
  }
}
