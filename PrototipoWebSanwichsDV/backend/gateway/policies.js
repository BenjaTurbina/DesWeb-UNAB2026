import { rateLimit } from 'express-rate-limit';
import { ApiError, ensure } from '../lib/errors.js';
import { authorizeOperation } from '../access/policies.js';
import { SecretProvider } from './secret-provider.js';
import { createHash } from 'node:crypto';

export class GatewayPolicy { async apply() { throw new Error('La política necesita una implementación.'); } }
// Obtiene la sesión y comprueba la identidad que realiza la solicitud.
export class AuthenticationPolicy extends GatewayPolicy {
  constructor(resolveContext, secrets = SecretProvider.local) { super(); this.resolveContext = resolveContext; this.secrets = secrets; }
  async apply(context) {
    const { req, route } = context;
    context.secretProvider = await this.secrets();
    const cookie = req.cookies?.sid;
    if (cookie && !context.secretProvider.readSession(cookie)) {
      ensure(route.service === 'S03' || (route.policy.access === 'public' && req.method === 'GET'),401,'SESSION_INVALID','La sesión no es válida. Actualiza la página.');
    }
    const technical = route.policy.access === 'technical' || (route.policy.access === 'cashier-or-service' && req.get('Authorization'));
    const publicRead = route.policy.access === 'public' && req.method === 'GET' && !(route.service === 'S01' && req.query.scope === 'admin');
    const identity = technical || publicRead ? { user:null,session:null } : await this.resolveContext(req);
    context.user=identity.user; context.session=identity.session;
  }
}
// Comprueba los permisos definidos para la operación solicitada.
export class AuthorizationPolicy extends GatewayPolicy {
  async apply(context) { authorizeOperation(context,context.route.service); }
}
// Limita las solicitudes para evitar que una cuenta o dirección sature la entrada.
export class RateLimitPolicy extends GatewayPolicy {
  constructor({ limit = 150, windowMs = 60000, keyGenerator } = {}) {
    super(); this.limit=limit; this.windowMs=windowMs; this.keyGenerator=keyGenerator;
    // El contador se crea al configurar la aplicación, antes de atender peticiones.
    this.middleware();
  }
  middleware() {
    const wait=String(Math.ceil(this.windowMs/1000));
    return this.handler ??= rateLimit({ windowMs:this.windowMs, limit:this.limit, standardHeaders:'draft-8', legacyHeaders:false,...(this.keyGenerator?{keyGenerator:this.keyGenerator}:{}),
      handler(req,res,next) { res.set('Retry-After',wait); next(new ApiError(429,'RATE_LIMITED','Demasiadas solicitudes. Espera un momento.')); } });
  }
  async apply({req,res}) { await new Promise((resolve,reject)=>this.middleware()(req,res,error=>error ? reject(error) : resolve())); }
  static install(app, enabled = true) {
    if (!enabled) return;
    app.use('/api',new RateLimitPolicy().middleware());
    for (const [path,limit] of [['/session',10],['/clients',5],['/password-recovery-requests',10],['/email-verification-requests',20],['/address-validations',10]]) {
      const middleware = new RateLimitPolicy({ limit }).middleware();
      app.use(`/api/v1${path}`,(req,res,next)=>req.method === 'POST' ? middleware(req,res,next) : next());
    }
    const catalog=new RateLimitPolicy({limit:120}).middleware();
    app.use('/api/v1/products',(req,res,next)=>req.method==='GET'?catalog(req,res,next):next());
  }
  static recovery(app,enabled=true) {
    if(!enabled) return;
    const middleware=new RateLimitPolicy({limit:3,windowMs:3600000,keyGenerator:req=>createHash('sha256').update(String(req.body?.email || '').trim().toLowerCase()).digest('hex')}).middleware();
    app.post('/api/v1/password-recovery-requests',(req,res,next)=>typeof req.body?.email==='string' && req.body.email.length<=254 ? middleware(req,res,next) : next());
  }
}
