// Comprueba la conexión con Gmail y la contraseña de aplicación sin enviar correos.
import nodemailer from 'nodemailer';
import { gmailOptions } from '../backend/integrations/mail.js';

let transport;
try {
  transport=nodemailer.createTransport(gmailOptions());
  await transport.verify();
  console.log('Conexión TLS y autenticación de Gmail correctas. Esta comprobación no envía correos.');
} catch(error) {
  console.error(error.code==='INTEGRATION_NOT_CONFIGURED'?'Primero ejecuta npm run email:configure.':error.code==='EAUTH'?'Google rechazó la autenticación. Comprueba la verificación en dos pasos y genera una contraseña de aplicación para este Gmail.':'No se pudo comprobar Gmail. Revisa la conexión de red y la configuración; no se envió ningún correo.');
  process.exitCode=1;
} finally {transport?.close();}
