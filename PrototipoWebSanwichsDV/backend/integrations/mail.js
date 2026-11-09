import nodemailer from 'nodemailer';
import { createHash } from 'node:crypto';
import { sendEmail as sendResend } from './resend.js';
import { ApiError, ensure } from '../lib/errors.js';

export const accountEmailEnabled=()=>process.env.ACCOUNT_EMAIL_DELIVERY_ENABLED===undefined ? process.env.INTEGRATION_DELIVERY_ENABLED==='true' : process.env.ACCOUNT_EMAIL_DELIVERY_ENABLED==='true';
export function mailConfigured() {
  if(process.env.EMAIL_PROVIDER==='gmail') return /^[^\s@]+@gmail\.com$/i.test(process.env.SMTP_USER || '') && /^[a-z]{16}$/i.test((process.env.SMTP_APP_PASSWORD || '').replace(/\s/g,''));
  return process.env.EMAIL_PROVIDER==='resend' && Boolean(process.env.RESEND_API_KEY);
}
// Prepara la conexión segura de Gmail usando la contraseña de aplicación configurada.
export function gmailOptions() {
  ensure(process.env.EMAIL_PROVIDER==='gmail' && mailConfigured(),503,'INTEGRATION_NOT_CONFIGURED','Falta configurar el Gmail dedicado y su contraseña de aplicación.');
  return {host:'smtp.gmail.com',port:465,secure:true,auth:{user:process.env.SMTP_USER.trim().toLowerCase(),pass:process.env.SMTP_APP_PASSWORD.replace(/\s/g,'')},tls:{minVersion:'TLSv1.2',rejectUnauthorized:true},connectionTimeout:7000,greetingTimeout:7000,socketTimeout:15000,logger:false,debug:false,disableFileAccess:true,disableUrlAccess:true};
}
// Selecciona el proveedor de correo y comprueba que el envío haya sido aceptado.
export function createMailSender(createTransport=options=>nodemailer.createTransport(options)) {
  return async function send({to,subject,text,idempotencyKey}) {
    if(process.env.EMAIL_PROVIDER!=='gmail') return sendResend({to,subject,text,idempotencyKey});
    const options=gmailOptions(),transport=createTransport(options);
    try {
      const response=await transport.sendMail({from:{name:'SandwichDV',address:options.auth.user},to,subject,text,messageId:`<${createHash('sha256').update(idempotencyKey).digest('hex')}@sandwichdv.local>`});
      ensure(response.accepted?.some(address=>String(address).toLowerCase()===to.toLowerCase()),502,'EMAIL_DELIVERY_PENDING','Gmail no aceptó el destinatario. El envío queda pendiente.');
      return {status:'sent',providerMessageId:response.messageId};
    } catch(error) {
      if(error instanceof ApiError) throw error;
      throw new ApiError(503,error.code==='EAUTH'?'EMAIL_AUTHENTICATION_FAILED':'EMAIL_DELIVERY_PENDING',error.code==='EAUTH'?'Gmail rechazó la configuración del remitente. Revisa su contraseña de aplicación.':'No se pudo confirmar el envío del correo. Vuelve a intentarlo más tarde.');
    } finally {transport.close?.();}
  };
}
export const sendEmail=createMailSender();
