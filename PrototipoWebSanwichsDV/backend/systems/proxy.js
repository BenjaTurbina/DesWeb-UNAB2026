import { serviceOwner, privateSystemNames } from './registry.js';
import { createTransport } from './transport.js';
import { SecretProvider } from '../gateway/secret-provider.js';
import { Readable } from 'node:stream';

export function createForwarder({ keys, urls }) {
  const transport = createTransport({ actor: 'entry', keys, urls });
  const catalogCache = new Map();
  const forward = async (service, req, res, context) => {
    const target = service==='receipt'?'billing':service === 'graphql' ? 'graphql' : service === 'media' ? 'inventory' : service === 'webpay' ? 'payments' : service === 'oneclick' ? 'clients' : serviceOwner(service);
    const headers = {};
    for (const name of ['cookie','origin','accept','content-type','authorization','x-csrf-token','idempotency-key','last-event-id']) if (req.get(name)) headers[name] = req.get(name);
    const body = ['GET','HEAD'].includes(req.method) || req.body === undefined ? undefined : Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body);
    if (serviceOwner(service) || service==='graphql') Object.assign(headers,(context?.secretProvider || await SecretProvider.local()).contextHeaders({ target,method:req.method,pathname:req.originalUrl,body,cookie:headers.cookie || '',user:context?.user,requestId:req.requestId }));
    const cacheable = service === 'S01' && req.method === 'GET' && req.query.scope !== 'admin';
    const cached = catalogCache.get(req.originalUrl);
    // Si inventario falla, puede mostrar una copia reciente del catálogo indicando que está desactualizada.
    function fallback() {
      if (!cacheable || !cached || Date.now() - cached.at > 60000) return false;
      res.set('Cache-Control', 'no-store').set('X-Catalog-Stale', 'true').status(200).json({ ...cached.body, requestId: req.requestId, meta: { ...cached.body.meta, stale: true, cacheAgeSeconds: Math.ceil((Date.now() - cached.at) / 1000) } });
      return true;
    }
    let response;
    const streaming=service==='C08',controller=streaming?new AbortController():null;
    if(streaming) res.once('close',()=>controller.abort());
    try { response = await transport.request(target, req.originalUrl, { method: req.method, headers, body, raw: true, timeoutMs: streaming?32000:context?.route?.controls.timeoutMs || (service==='webpay'?40000:20000),...(controller?{signal:controller.signal}:{}) }); }
    catch (error) { if (fallback()) return; throw error; }
    if (response.status >= 500 && fallback()) { await response.arrayBuffer(); return; }
    if(streaming && response.ok) {
      res.status(200).set({'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});res.flushHeaders();
      const stream=Readable.fromWeb(response.body);stream.on('error',()=>res.end());stream.pipe(res);return;
    }
    const data = Buffer.from(await response.arrayBuffer());
    if (cacheable && response.status === 200) {
      if (catalogCache.size >= 50) catalogCache.delete(catalogCache.keys().next().value);
      catalogCache.set(req.originalUrl, { at: Date.now(), body: JSON.parse(data.toString('utf8')) });
    }
    if (['S10','S11'].includes(service) && response.ok) catalogCache.clear();
    for (const name of ['content-type','cache-control','referrer-policy','location','retry-after','www-authenticate','idempotency-replayed','x-request-id']) {
      const value = response.headers.get(name); if (value) res.set(name, value);
    }
    for (const cookie of response.headers.getSetCookie()) res.append('Set-Cookie', cookie);
    res.status(response.status).send(data);
  };
  forward.context = async req => {
    if (typeof req.cookies?.sid !== 'string') return { user: null, session: null };
    return transport.rpc('clients', '/internal/access-context', { sid: req.cookies.sid });
  };
  let healthUntil=0,healthResult;
  forward.health = () => {
    if(Date.now()>=healthUntil) {
      healthUntil=Date.now()+2000;
      healthResult=Promise.allSettled(privateSystemNames.map(async target=>{
        const response=await transport.request(target,'/internal/health',{method:'GET',raw:true,timeoutMs:1200});
        await response.arrayBuffer();return response.ok;
      })).then(results=>results.every(value=>value.status==='fulfilled' && value.value));
    }
    return healthResult;
  };
  return forward;
}
