// Comprueba la selección del proveedor de correo y el resultado de los envíos simulados.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMailSender, gmailOptions } from '../../backend/integrations/mail.js';
import { systemEnvironment } from '../../backend/integration/environment.js';

const settings={EMAIL_PROVIDER:'gmail',SMTP_USER:'sandwichdv.sender@gmail.com',SMTP_APP_PASSWORD:'abcd efgh ijkl mnop',EMAIL_FROM:'onboarding@resend.dev'};
let previous;
before(()=>{previous=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));});
beforeEach(()=>Object.assign(process.env,settings));
after(()=>{for(const [key,value] of Object.entries(previous)) if(value===undefined) delete process.env[key];else process.env[key]=value;});
const message={to:'recipient@example.test',subject:'Prueba',text:'Texto de prueba',idempotencyKey:'verification:test:1'};

test('Gmail: TLS, contraseña de aplicación y remitente dedicado; sin archivos ni trazas SMTP',async()=>{
  let options,sent,closed=false;
  const send=createMailSender(value=>{options=value;return {sendMail:async input=>{sent=input;return {accepted:[message.to],messageId:'fake-id'};},close:()=>{closed=true;}};});
  const result=await send(message);assert.equal(result.status,'sent');assert.equal(options.host,'smtp.gmail.com');assert.equal(options.port,465);assert.equal(options.secure,true);assert.equal(options.auth.pass,'abcdefghijklmnop');
  assert.equal(options.tls.rejectUnauthorized,true);assert.equal(options.logger,false);assert.equal(options.debug,false);assert.equal(options.disableFileAccess,true);assert.equal(options.disableUrlAccess,true);
  assert.equal(sent.from.address,settings.SMTP_USER);assert.equal(sent.to,message.to);assert.ok(sent.messageId);assert.equal(closed,true);
});
test('Gmail: configuración ausente no abre una conexión ni afirma un envío',async()=>{
  delete process.env.SMTP_APP_PASSWORD;let opened=false;
  const send=createMailSender(()=>{opened=true;throw new Error('No debe conectarse');});
  await assert.rejects(send(message),{code:'INTEGRATION_NOT_CONFIGURED'});assert.equal(opened,false);assert.throws(()=>gmailOptions(),{code:'INTEGRATION_NOT_CONFIGURED'});
});
test('Gmail: destinatario rechazado y error de autenticación no se presentan como enviados',async()=>{
  const rejected=createMailSender(()=>({sendMail:async()=>({accepted:[],rejected:[message.to]})}));await assert.rejects(rejected(message),{code:'EMAIL_DELIVERY_PENDING'});
  const failed=createMailSender(()=>({sendMail:async()=>{throw Object.assign(new Error('contraseña secreta ficticia'),{code:'EAUTH'});}}));
  await assert.rejects(failed(message),error=>error.code==='EMAIL_AUTHENTICATION_FAILED' && !error.message.includes('secreta ficticia'));
});
test('Gmail: las credenciales solo llegan a los procesos de correo',()=>{
  for(const actor of ['entry','inventory','orders','payments','dispatch','storage','graphql','reporting']) {
    const env=systemEnvironment(actor,settings);assert.equal(env.SMTP_USER,undefined,actor);assert.equal(env.SMTP_APP_PASSWORD,undefined,actor);
  }
  assert.equal(systemEnvironment('clients',settings).SMTP_USER,settings.SMTP_USER);assert.equal(systemEnvironment('billing',settings).SMTP_APP_PASSWORD,settings.SMTP_APP_PASSWORD);
});
