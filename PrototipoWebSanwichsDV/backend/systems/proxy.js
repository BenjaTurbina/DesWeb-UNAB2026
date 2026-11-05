import { serviceOwner } from './registry.js';
import { createTransport } from './transport.js';

export function createForwarder({ keys, urls }) {
  const transport = createTransport({ actor: 'entry', keys, urls });
  const catalogCache = new Map();
  return async (service, req, res) => {
    const target = service === 'media' ? 'inventory' : service === 'webpay' ? 'payments' : service === 'oneclick' ? 'clients' : serviceOwner(service);
    const headers = {};
    for (const name of ['cookie','origin','accept','content-type','authorization','x-csrf-token','idempotency-key']) if (req.get(name)) headers[name] = req.get(name);
    const body = ['GET','HEAD'].includes(req.method) || req.body === undefined ? undefined : Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body);
    const cacheable = service === 'S01' && req.method === 'GET' && req.query.scope !== 'admin';
    const cached = catalogCache.get(req.originalUrl);
    function fallback() {
      if (!cacheable || !cached || Date.now() - cached.at > 60000) return false;
      res.set('Cache-Control', 'no-store').set('X-Catalog-Stale', 'true').status(200).json({ ...cached.body, requestId: req.requestId, meta: { ...cached.body.meta, stale: true, cacheAgeSeconds: Math.ceil((Date.now() - cached.at) / 1000) } });
      return true;
    }
    let response;
    try { response = await transport.request(target, req.originalUrl, { method: req.method, headers, body, raw: true, timeoutMs: 20000 }); }
    catch (error) { if (fallback()) return; throw error; }
    if (response.status >= 500 && fallback()) { await response.arrayBuffer(); return; }
    const data = Buffer.from(await response.arrayBuffer());
    if (cacheable && response.status === 200) {
      if (catalogCache.size >= 50) catalogCache.delete(catalogCache.keys().next().value);
      catalogCache.set(req.originalUrl, { at: Date.now(), body: JSON.parse(data.toString('utf8')) });
    }
    if (['S10','S11'].includes(service) && response.ok) catalogCache.clear();
    for (const name of ['content-type','cache-control','location','retry-after','www-authenticate','idempotency-replayed','x-request-id']) {
      const value = response.headers.get(name); if (value) res.set(name, value);
    }
    for (const cookie of response.headers.getSetCookie()) res.append('Set-Cookie', cookie);
    res.status(response.status).send(data);
  };
}
