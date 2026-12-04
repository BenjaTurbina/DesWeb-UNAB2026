import { ApiError, ensure } from '../lib/errors.js';
import { accountReady, csrf, internal, requireRoles } from '../lib/security.js';


const staff = ['administrator', 'owner', 'cashier', 'dispatch'];
export const operationPolicies = Object.freeze({
  S01: { access: 'public', adminRoles: ['administrator', 'owner'] },
  S02: { access: 'anonymous' },
  S03: { access: 'public' },
  S04: { access: 'anonymous' },
  S05: { access: 'optional-client' },
  S06: { roles: ['client'] }, S07: { roles: ['client'] }, S08: { roles: ['client'] },
  S09: { roles: ['administrator', 'owner'] },
  S10: { roles: ['administrator'] }, S11: { roles: ['administrator'] },
  S12: { access: 'technical', purpose: 'email', caller: 'clients' },
  S13: { access: 'technical', purpose: 'payment', caller: 'payments' },
  S14: { access: 'cashier-or-service', roles: ['cashier'], purpose: 'receipt', caller: 'billing' },
  S15: { roles: ['administrator'] }, S16: { roles: ['administrator'] },
  S17: { roles: ['administrator'] }, S18: { roles: ['administrator', 'client'] },
  S19: { roles: ['administrator', 'dispatch'] }, S20: { roles: ['administrator', 'dispatch'] },
  S21: { roles: ['administrator'] }, S22: { roles: ['administrator'] },
  A01: { roles: ['client', ...staff] },
  A02: { roles: ['client'] }, A03: { roles: ['client'] }, A04: { roles: ['client'] },
  A05: { access: 'public' },
  A06: { access: 'anonymous' }, A07: { access: 'anonymous' },
  A08: { access: 'anonymous' }, A09: { access: 'anonymous' },
  A10: { roles: ['client'] },
  A11: { roles: ['administrator'] }, A12: { roles: ['administrator'] },
  A13: { roles: ['administrator'] }, A14: { roles: ['administrator'] },
  A15: { roles: ['administrator'] },
  C01: { access: 'public' }, C02: { roles: ['client'] },
  C03: { roles: ['cashier'] },
  C04: { roles: ['client', 'administrator', 'dispatch'] },
  C06: { roles: ['client', 'administrator', 'dispatch'] },
  C07: { access: 'public' }, C08: { roles: ['administrator', 'dispatch'] },
  C09: { roles: ['administrator', 'owner'] }, C10: { roles: ['administrator', 'dispatch'] }, C11: { roles: ['client'] }
});

export function withPolicies(routes) {
  return routes.map(route => {
    const policy = operationPolicies[route[0]];
    if (!policy) throw new Error(`La operación ${route[0]} necesita una política explícita.`);
    return [...route.slice(0, 4), policy];
  });
}

export function authorizeOperation(ctx, service, { publicEntry = true } = {}) {
  const policy = operationPolicies[service];
  ensure(policy, 403, 'FORBIDDEN', 'La operación no tiene una política de acceso.');
  if (policy.access === 'technical' || (policy.access === 'cashier-or-service' && ctx.req.get('Authorization'))) {
    ensure(!publicEntry, 403, 'PRIVATE_ROUTE_REQUIRED', 'Esta operación técnica solo está disponible en la red privada.');
    ensure(ctx.req.serviceActor === policy.caller, 403, 'SERVICE_CALLER_FORBIDDEN', 'La identidad técnica no puede ejecutar esta operación.');
    internal(ctx, policy.purpose);
  } else if (policy.access === 'anonymous') {
    ensure(!accountReady(ctx.user), 403, 'ANONYMOUS_REQUIRED', 'Cierra la sesión actual para usar esta operación.');
  } else if (policy.access === 'optional-client') {
    if (accountReady(ctx.user)) requireRoles(ctx, ['client']);
  } else if (policy.roles) requireRoles(ctx, policy.roles);
  if (service === 'S01' && ctx.req.query.scope === 'admin') requireRoles(ctx, policy.adminRoles);
  if (!['GET', 'HEAD'].includes(ctx.req.method) && !ctx.serviceIdentity) csrf(ctx);
}

const pattern = route => new RegExp('^' + route.split('/').map(part => part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('/') + '/?$', 'i');
export function methodBoundary(routes) {
  const resources = routes.map(([, method, path]) => ({ method: method.toUpperCase(), path: pattern(path) }));
  return (req, res, next) => {
    // La eliminación histórica no existe; A04 sigue permitiendo eliminar la tarjeta propia.
    if (req.method === 'DELETE' && /^\/(?:products|orders|users)(?:\/[^/]+)?\/?$/i.test(req.path)) {
      return next(new ApiError(403, 'HISTORICAL_DELETE_FORBIDDEN', 'Los registros históricos no se eliminan mediante esta API.'));
    }
    const allowed = resources.filter(route => route.path.test(req.path)).map(route => route.method);
    if (allowed.length && !allowed.includes(req.method)) {
      res.set('Allow', [...new Set(allowed)].join(', '));
      return next(new ApiError(405, 'METHOD_NOT_ALLOWED', 'El método no está disponible para esta ruta.'));
    }
    next();
  };
}
