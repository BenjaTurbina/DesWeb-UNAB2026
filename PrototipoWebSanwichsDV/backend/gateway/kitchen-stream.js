// Envía los cambios de cocina al navegador mientras la sesión siga autorizada.
import { z } from 'zod';
import { parse,id } from '../lib/validation.js';
import { SecretProvider } from './secret-provider.js';
import { AuthenticationPolicy,AuthorizationPolicy } from './policies.js';
import { operationPolicies } from '../access/policies.js';
import { ensure } from '../lib/errors.js';

export function kitchenStreamRoute(app,{transport,grpc}) {
  const authentication=new AuthenticationPolicy(req=>transport.rpc('clients','/internal/access-context',{sid:req.cookies?.sid || ''}));
  app.get('/api/v1/kitchen-events',async(req,res)=>{
    const claims=(await SecretProvider.local()).verifyContext(req,'graphql');
    req.requestId=claims.requestId;res.set('X-Request-Id',claims.requestId);
    const query=parse(z.strictObject({branchId:id.optional()}),req.query,'query');
    const lastEventId=req.get('Last-Event-Id');
    if(lastEventId) parse(z.string().regex(/^\d{1,16}$/),lastEventId,'header');
    const context={req,route:{service:'C08',policy:operationPolicies.C08}};
    await authentication.apply(context); await new AuthorizationPolicy().apply(context);
    ensure(context.user?._id.toHexString()===claims.userId && context.user.role===claims.role,401,'GATEWAY_IDENTITY_INVALID','La sesión ya no corresponde al contexto autorizado.');
    const stream=await grpc.kitchenStream({branchId:query.branchId,lastEventId});
    const stop=()=>stream.cancel(); res.once('close',stop);
    res.status(200).set({'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders();
    res.write('retry: 2000\n\n');
    let checking=false;
    // Vuelve a revisar el acceso mientras la conexión de eventos está abierta.
    const heartbeat=setInterval(async()=>{
      if(checking || res.destroyed) return;checking=true;
      try {
        await authentication.apply(context);await new AuthorizationPolicy().apply(context);
        if(!res.writableNeedDrain) res.write(': keepalive\n\n');
      } catch { if(!res.destroyed) {res.write('event: access_revoked\ndata: {}\n\n');res.end();} stop(); }
      finally {checking=false;}
    },2000);heartbeat.unref();
    try {
      for await(const event of stream) {
        if(res.destroyed) break;
        const data=`id: ${event.event_id}\nevent: kitchen\ndata: ${JSON.stringify(event)}\n\n`;
        if(!res.write(data)) await new Promise(resolve=>{
          const done=()=>{res.removeListener('drain',done);res.removeListener('close',done);resolve();};
          res.once('drain',done);res.once('close',done);
        });
      }
    } catch { /* El navegador retoma los eventos desde el último recibido al recuperar la conexión. */ }
    finally {clearInterval(heartbeat);res.removeListener('close',stop);stop();if(!res.destroyed) res.end();}
  });
}
