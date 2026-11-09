// Registra el resultado y la duración de las solicitudes sin copiar datos personales.
import { randomUUID } from 'node:crypto';

export function safeLog(entry,sink=console.info) {
  const requestId=typeof entry.requestId==='string' && /^[a-f\d-]{36}$/i.test(entry.requestId)?entry.requestId:randomUUID();
  const method=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(entry.method)?entry.method:'POST';
  const status=Number.isInteger(entry.status) && entry.status>=100 && entry.status<=599?entry.status:500;
  const durationMs=Number.isFinite(entry.durationMs)?Math.max(0,Math.round(entry.durationMs*100)/100):0;
  sink(JSON.stringify({requestId,method,status,durationMs}));
}
export function requestLogger(req,res,next) {
  if(req.privacyLogged) return next();req.privacyLogged=true;req.requestId ||= randomUUID();
  const start=performance.now();
  res.once('finish',()=>safeLog({requestId:req.requestId,method:req.method,status:res.statusCode,durationMs:performance.now()-start}));
  next();
}
