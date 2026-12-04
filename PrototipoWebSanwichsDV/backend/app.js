import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { routes } from './routes.js';
import { installFrontend } from './frontend.js';
import { ApiError, ensure } from './lib/errors.js';
import { parse, oid } from './lib/validation.js';
import { z } from 'zod';
import { sessionContext } from './lib/security.js';
import { authorizeOperation, methodBoundary } from './access/policies.js';
import { adapters as defaultAdapters } from './integrations/adapters.js';
import { webpayRoutes } from './integrations/webpay-routes.js';
import { accountRoutes } from './account/routes.js';
import { cardProvider } from './integrations/oneclick.js';
import { oneclickRoutes } from './integrations/oneclick-routes.js';
import { serviceOwner } from './systems/registry.js';
import { accountMailRoutes } from './systems/account-mail.js';
import { contextRoutes } from './systems/context-routes.js';
import { ApiGateway } from './gateway/api-gateway.js';
import { RateLimitPolicy } from './gateway/policies.js';
import { SecretProvider } from './gateway/secret-provider.js';
import { requestLogger } from './privacy/logging.js';
import { installGraphQLEdge } from './gateway/graphql-edge.js';
import { receiptRoutes } from './billing/receipt-routes.js';

export function createApp({ db, client, adapters = defaultAdapters, cards = cardProvider, rateLimits = true, system, forward, systemDependencies }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  // Configura las cabeceras de seguridad y los recursos externos que puede cargar la página.
  app.use(helmet({ contentSecurityPolicy: { directives: { 'script-src': ["'self'", 'https://cdn.jsdelivr.net'], 'style-src': ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'], 'font-src': ["'self'", 'https://fonts.gstatic.com'], 'img-src': ["'self'", 'data:'], 'form-action': ["'self'", 'https://webpay3gint.transbank.cl'], 'upgrade-insecure-requests': null } } }));
  app.use(cookieParser());
  // Asigna un identificador a cada solicitud para poder seguir sus errores en los registros.
  app.use((req,res,next)=>{
    req.requestId=randomUUID(); res.set('X-Request-Id',req.requestId);
    if (req.path.startsWith('/api')) res.set('Cache-Control','no-store');
    next();
  });
  app.use(requestLogger);
  if (!system) app.get('/health',async(req,res)=>{
    let ready=false;
    try {if(forward) ready=await forward.health();else {await db.collection('reportingState').findOne({_id:'backfill-v1'});ready=true;}}
    catch { /* Solo se comunica disponibilidad, sin detalles de infraestructura. */ }
    res.set('Cache-Control','no-store').status(ready?200:503).json({status:ready?'ready':'degraded',requestId:req.requestId});
  });
  // La entrada pública descarta identidades enviadas por el navegador y bloquea las rutas internas.
  if (!system) {
    app.use((req,res,next)=>{ ApiGateway.stripUntrustedIdentity(req); next(); });
    app.use(['/api/v1/graphql','/api/v1/internal','/internal'],()=>{ throw new ApiError(403,'PRIVATE_ROUTE_REQUIRED','Esta ruta solo está disponible en la red privada.'); });
  }
  if (forward) {
    app.get('/documents/receipts/:receiptId',(req,res)=>forward('receipt',req,res));
    app.use('/integrations/accounts', express.raw({ type: () => true, limit: '4kb' }), (req, res) => forward('oneclick', req, res));
    app.use('/integrations/webpay', express.raw({ type: () => true, limit: '1mb' }), (req, res) => forward('webpay', req, res));
    app.use('/integrations/oneclick', express.raw({ type: () => true, limit: '1mb' }), (req, res) => forward('oneclick', req, res));
  } else {
    if(!system || system==='billing') receiptRoutes(app,{db,resolveSession:systemDependencies?.sessionContext});
    if (!system || system === 'payments') webpayRoutes(app, { db, client, adapters, resolveSession: systemDependencies?.sessionContext });
    if (!system || system === 'clients') oneclickRoutes(app, { db, client, cards });
    if (!system || system === 'clients') accountMailRoutes(app, { db, client });
  }
  RateLimitPolicy.install(app,rateLimits);
  if(forward) installGraphQLEdge(app,forward);
  app.all('/graphql',(_req,res)=>res.set('Allow','POST').status(405).json({error:{code:'METHOD_NOT_ALLOWED',message:'Usa POST para consultar el gateway.'}}));
  // Cada proceso registra solamente las operaciones que le corresponden.
  const operations = [...routes, ...accountRoutes, ...contextRoutes].filter(([service]) => !system || serviceOwner(service) === system);
  app.use('/api/v1', methodBoundary(operations));
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is('application/json')) return next(new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Envía un cuerpo JSON.'));
    next();
  });
  const jsonSmall = express.json({ limit: '256kb' }), jsonImage = express.json({ limit: '8mb' });
  app.use('/api', (req, res, next) => /\/v1\/products(?:\/[a-f\d]{24})?$/i.test(req.path) && ['POST', 'PUT'].includes(req.method) ? jsonImage(req, res, next) : jsonSmall(req, res, next));
  RateLimitPolicy.recovery(app,rateLimits);
  if (forward) new ApiGateway({ operations,forward }).install(app);
  for (const [service, method, path, handler, policy] of operations) {
    if (forward) continue;
    app[method](`/api/v1${path}`, async (req, res) => {
      let claims;
      if (system && ['entry','graphql'].includes(req.serviceActor)) {
        claims = (await SecretProvider.local()).verifyContext(req,system);
        req.requestId = claims.requestId; res.set('X-Request-Id',req.requestId);
      }
      const publicCatalogRead = !claims?.userId && (['C01','C07'].includes(service) || service === 'S01' && req.query.scope !== 'admin');
      const identity=publicCatalogRead ? {user:null,session:null,req,res,secretProvider:await SecretProvider.local()} : systemDependencies?.sessionContext ? {...await systemDependencies.sessionContext(req),req,res,secretProvider:await SecretProvider.local(),sessionVerifiedByClients:true} : await sessionContext(req,res,db);
      const context = { db, client, adapters, cards, system, dependencies: systemDependencies, ...identity };
      if (claims?.userId) ensure(context.user?._id.toHexString() === claims.userId && context.user.role === claims.role,401,'GATEWAY_IDENTITY_INVALID','La sesión ya no corresponde a la identidad autorizada.');
      // Comprueba la sesión y los permisos antes de ejecutar la operación solicitada.
      authorizeOperation(context, service, { publicEntry: !system });
      if (method === 'get') ensure(req.body === undefined, 400, 'VALIDATION_ERROR', 'Esta consulta no admite cuerpo.');
      if (!['S01', 'S09', 'S15', 'S19', 'S21', 'C03','C07','A11'].includes(service)) parse(z.strictObject({}), req.query, 'query');
      const response = await handler(context);
      if (response.replayed) res.set('Idempotency-Replayed', 'true');
      res.status(response.status).json({ data: response.data, ...(response.meta ? { meta: response.meta } : {}), requestId: req.requestId });
    });
  }
  app.use('/api', () => { throw new ApiError(404, 'RESOURCE_NOT_FOUND', 'Esta operación no existe.'); });
  app.get('/media/:imageId', async (req, res) => {
    if (forward) return forward('media', req, res);
    ensure(!system || system === 'inventory', 404, 'RESOURCE_NOT_FOUND', 'Esta operación pertenece a inventario.');
    const image = await db.collection('images').findOne({ _id: oid(req.params.imageId) });
    ensure(image, 404, 'RESOURCE_NOT_FOUND', 'La imagen no está disponible.');
    res.type(image.mimeType).send(Buffer.from(image.data.buffer));
  });
  if (!system) installFrontend(app);
  // Devuelve los errores con el mismo formato y oculta los detalles internos del servidor.
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    let mapped = error;
    if (error.type === 'entity.parse.failed') mapped = new ApiError(400, 'INVALID_JSON', 'El JSON no es válido.');
    if (error.type === 'entity.too.large') mapped = new ApiError(413, 'PAYLOAD_TOO_LARGE', 'La solicitud supera el tamaño permitido.');
    if (error.code === 11000) {
      const field = error.keyPattern?.email ? 'email' : error.keyPattern?.run ? 'run' : null;
      mapped = new ApiError(409, field === 'email' ? 'EMAIL_ALREADY_USED' : field === 'run' ? 'RUN_ALREADY_USED' : 'DUPLICATE_RESOURCE', 'El correo, RUN o recurso ya está registrado.', field ? [{ field: `body.${field}`, code: 'DUPLICATE', message: 'Utiliza un valor que no esté registrado.' }] : []);
    }
    if (error.name?.startsWith('Mongo') && error.code !== 11000) mapped = new ApiError(503, 'SERVICE_UNAVAILABLE', 'La base de datos no está disponible para esta operación.');
    const status = mapped instanceof ApiError ? mapped.status : 500;
    const requestId = req.requestId || randomUUID();
    if (status === 401) res.set('WWW-Authenticate', req.get('Authorization') || req.path.includes('/internal/') || req.path.endsWith('/confirmation') ? 'Bearer realm="SandwichDV-services"' : 'Session realm="SandwichDV"');
    if (status === 503) res.set('Retry-After', '5');
    res.status(status).set('Cache-Control', 'no-store').json({ error: { code: mapped.code && typeof mapped.code === 'string' ? mapped.code : 'INTERNAL_ERROR', message: status === 500 ? 'Ocurrió un problema inesperado.' : mapped.message, fields: mapped.fields || [] }, requestId });
  });
  return app;
}
