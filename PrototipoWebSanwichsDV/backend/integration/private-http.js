import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs/promises';
import { Readable } from 'node:stream';
import { serviceCredentials } from './credentials.js';
import { RotatingCertificates } from './certificates.js';
import { ensure } from '../lib/errors.js';
import { config } from '../config.js';

const agents=new Map();
export async function privateFetch(actor,target,address,options={}) {
  const url=new URL(address);ensure(url.protocol==='https:',503,'PRIVATE_TLS_REQUIRED','La comunicación privada requiere mTLS.');
  const body=options.body===undefined?undefined:Buffer.isBuffer(options.body)?options.body:Buffer.from(options.body);
  const requestHeaders={...options.headers};
  if(body!==undefined) {
    // Indica el tamaño real del cuerpo para que el servicio receptor lea el JSON completo.
    for(const header of Object.keys(requestHeaders)) if(['content-length','transfer-encoding'].includes(header.toLowerCase())) delete requestHeaders[header];
    requestHeaders['Content-Length']=String(body.length);
  }
  const material=(await serviceCredentials(actor)).tls(),key=`${actor}:${target}:${url.host}`,previous=agents.get(key);
  if(previous?.kid!==material.kid) {
    previous?.agent.destroy();
    agents.set(key,{kid:material.kid,agent:new https.Agent({keepAlive:true,maxSockets:32,ca:material.ca,cert:material.cert,key:material.key,servername:`${target}.sandwichdv.internal`,minVersion:'TLSv1.3',maxVersion:'TLSv1.3',rejectUnauthorized:true})});
  }
  return new Promise((resolve,reject)=>{
    const req=https.request(url,{method:options.method || 'GET',headers:requestHeaders,agent:agents.get(key).agent,signal:options.signal},response=>{
      const headers=new Headers();for(let index=0;index<response.rawHeaders.length;index+=2) headers.append(response.rawHeaders[index],response.rawHeaders[index+1]);
      resolve(new Response([204,205,304].includes(response.statusCode)?null:Readable.toWeb(response),{status:response.statusCode,headers}));
    });
    req.on('error',error=>reject(options.signal?.aborted?options.signal.reason:error));
    req.end(body);
  });
}
export function closePrivateConnections() {for(const {agent} of agents.values()) agent.destroy();agents.clear();}

export async function createPrivateHttpsServer(name,app) {
  const identity=await serviceCredentials(name),provider=new RotatingCertificates(identity),tls=identity.tls();
  const server=https.createServer({ca:tls.ca,cert:tls.cert,key:tls.key,requestCert:true,rejectUnauthorized:true,minVersion:'TLSv1.3',maxVersion:'TLSv1.3'},app);
  const update=value=>server.setSecureContext({ca:provider.current.ca,cert:value.certificate,key:value.privateKey,minVersion:'TLSv1.3',maxVersion:'TLSv1.3'});
  provider.addIdentityCertificateListener(update);server.once('close',()=>provider.close());return server;
}
export async function createPublicServer(app,{origin,host='127.0.0.1'}={}) {
  const secure=origin?.startsWith('https:');
  ensure(secure || ['127.0.0.1','localhost','::1'].includes(host),500,'PUBLIC_TLS_REQUIRED','La entrada externa requiere HTTPS. HTTP se limita al desarrollo en el propio computador.');
  if(!secure) return http.createServer(app);
  ensure(!config.production || process.env.HTTPS_CERT_FILE && process.env.HTTPS_KEY_FILE,500,'PUBLIC_CERTIFICATE_REQUIRED','Configura el certificado HTTPS de la entrada pública antes de iniciar producción.');
  let tls;
  if(process.env.HTTPS_CERT_FILE && process.env.HTTPS_KEY_FILE) tls={cert:await fs.readFile(process.env.HTTPS_CERT_FILE),key:await fs.readFile(process.env.HTTPS_KEY_FILE)};
  else tls=(await serviceCredentials('entry')).tls();
  return https.createServer({cert:tls.cert,key:tls.key,minVersion:'TLSv1.3',maxVersion:'TLSv1.3'},app);
}
