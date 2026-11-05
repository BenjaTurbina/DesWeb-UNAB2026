import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { routes } from './routes.js';
import { root } from './config.js';
import { ApiError, ensure } from './lib/errors.js';
import { parse, oid } from './lib/validation.js';
import { z } from 'zod';
import { csrf, internal, requireRoles, sessionContext } from './lib/security.js';
import { adapters as defaultAdapters } from './integrations/adapters.js';
import { webpayRoutes } from './integrations/webpay-routes.js';
import { accountRoutes } from './account/routes.js';
import { cardProvider } from './integrations/oneclick.js';
import { oneclickRoutes } from './integrations/oneclick-routes.js';
import { serviceOwner } from './systems/registry.js';
import { accountMailRoutes } from './systems/account-mail.js';
import { contextRoutes } from './systems/context-routes.js';

export function createApp({ db, client, adapters = defaultAdapters, cards = cardProvider, rateLimits = true, system, forward, systemDependencies }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  app.use(helmet({ contentSecurityPolicy: { directives: { 'script-src': ["'self'", 'https://cdn.jsdelivr.net'], 'style-src': ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'], 'font-src': ["'self'", 'https://fonts.gstatic.com'], 'img-src': ["'self'", 'data:'], 'form-action': ["'self'", 'https://webpay3gint.transbank.cl'], 'upgrade-insecure-requests': null } } }));
  app.use(cookieParser());
  if (forward) {
    app.use('/integrations/accounts', express.raw({ type: () => true, limit: '4kb' }), (req, res) => forward('oneclick', req, res));
    app.use('/integrations/webpay', express.raw({ type: () => true, limit: '1mb' }), (req, res) => forward('webpay', req, res));
    app.use('/integrations/oneclick', express.raw({ type: () => true, limit: '1mb' }), (req, res) => forward('oneclick', req, res));
  } else {
    if (!system || system === 'payments') webpayRoutes(app, { db, client, adapters });
    if (!system || system === 'clients') oneclickRoutes(app, { db, client, cards });
    if (!system || system === 'clients') accountMailRoutes(app, { db, client });
  }
  app.use('/api', (req, res, next) => {
    req.requestId = randomUUID(); res.set('X-Request-Id', req.requestId).set('Cache-Control', 'no-store'); next();
  });
  if (rateLimits) {
    const handler = (req, res, next) => { res.set('Retry-After', '60'); next(new ApiError(429, 'RATE_LIMITED', 'Demasiadas solicitudes. Espera un momento.')); };
    app.use('/api', rateLimit({ windowMs: 60000, limit: 150, standardHeaders: 'draft-8', legacyHeaders: false, handler }));
    for (const path of ['/session', '/clients', '/password-recovery-requests']) {
      const limiter = rateLimit({ windowMs: 60000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, handler });
      app.use(`/api/v1${path}`, (req, res, next) => req.method === 'POST' ? limiter(req, res, next) : next());
    }
  }
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is('application/json')) return next(new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Envía un cuerpo JSON.'));
    next();
  });
  const jsonSmall = express.json({ limit: '256kb' }), jsonImage = express.json({ limit: '8mb' });
  app.use('/api', (req, res, next) => /\/v1\/products(?:\/[a-f\d]{24})?$/i.test(req.path) && ['POST', 'PUT'].includes(req.method) ? jsonImage(req, res, next) : jsonSmall(req, res, next));
  for (const [service, method, path, handler, policy] of [...routes, ...accountRoutes, ...contextRoutes]) {
    if (system && serviceOwner(service) !== system) continue;
    if (forward) { app[method](`/api/v1${path}`, (req, res) => forward(service, req, res)); continue; }
    app[method](`/api/v1${path}`, async (req, res) => {
      const context = { db, client, adapters, cards, system, dependencies: systemDependencies, ...await sessionContext(req, res, db) };
      if (Array.isArray(policy)) requireRoles(context, policy);
      if (['email', 'payment'].includes(policy)) internal(context, policy);
      else if (policy === 'receipt' && req.get('Authorization')) internal(context, 'receipt');
      else if (policy === 'receipt') requireRoles(context, ['cashier']);
      if (method !== 'get' && !context.serviceIdentity) csrf(context);
      if (method === 'get') ensure(req.body === undefined, 400, 'VALIDATION_ERROR', 'Esta consulta no admite cuerpo.');
      if (!['S01', 'S09', 'S15', 'S19'].includes(service)) parse(z.strictObject({}), req.query, 'query');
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
  if (!system) app.get('/', (req, res) => res.redirect('/Pedir.html'));
  // Solo se sirven recursos públicos. Nunca .env, código del servidor o documentación privada.
  const pages = ['Pedir.html', 'checkout.html', 'admin.html', 'nosotros.html', 'sucursales.html'];
  const files = [...pages, 'styles.css', 'admin.css', 'checkout.css', 'nosotros.css', 'acciones_pedir.js', 'auth_pedir.js', 'carrito_checkout.js', 'catalogo_loading.js', 'checkout.js', 'checkout_integracion.js', 'admin.js', 'api.js', 'integracion_backend.js', 'cuenta.js'];
  if (!system) {
    for (const file of files) app.get(`/${file}`, (req, res) => res.sendFile(file, { root }));
    app.use('/imagenes', express.static(`${root}/imagenes`, { dotfiles: 'deny', index: false }));
  }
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
    if (status === 500) console.error(JSON.stringify({ requestId, code: 'INTERNAL_ERROR', type: error.name }));
    res.status(status).set('Cache-Control', 'no-store').json({ error: { code: mapped.code && typeof mapped.code === 'string' ? mapped.code : 'INTERNAL_ERROR', message: status === 500 ? 'Ocurrió un problema inesperado.' : mapped.message, fields: mapped.fields || [] }, requestId });
  });
  return app;
}
