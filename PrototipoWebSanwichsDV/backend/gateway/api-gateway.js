import { ensure } from '../lib/errors.js';
import { serviceOwner } from '../systems/registry.js';
import { AuthenticationPolicy, AuthorizationPolicy } from './policies.js';
import { RequestContractPolicy,routeControls } from './route-controls.js';

export class ServiceTarget {
  constructor(system, forward) { ensure(system && typeof forward === 'function',500,'GATEWAY_TARGET_INVALID','La ruta requiere un destino interno.'); this.system=system; this.forward=forward; }
  execute(service,req,res,context) { return this.forward(service,req,res,context); }
}
export class RouteDefinition {
  constructor([service,method,path,handler,policy], target, policies = []) {
    Object.assign(this,{service,method,path,handler,policy,target,policies});
    this.controls=routeControls[service] || {timeoutMs:5000,credential:`${target.system}-service-token`};
    this.category = policy.access === 'technical' ? 'internal' : policy.roles?.every(role=>role !== 'client') || policy.access === 'cashier-or-service' ? 'administrative' : policy.roles ? 'authenticated' : 'anonymous';
    this.specificity = path.split('/').reduce((score,part)=>score+(part ? part.startsWith(':') ? 1 : 10 : 0),0);
  }
  async execute(req,res) {
    const context={req,res,route:this};
    // Comprueba el acceso y los datos de entrada antes de reenviar la solicitud.
    for (const policy of this.policies) await policy.apply(context);
    return this.target.execute(this.service,req,res,context);
  }
  categoryFor(req) { return this.service === 'S01' && req.query?.scope === 'admin' ? 'administrative' : this.service === 'S14' && req.get('Authorization') ? 'internal' : this.category; }
}
export class ApiGateway {
  constructor({operations,forward,secretProvider}) {
    ensure(operations.length>0,500,'GATEWAY_ROUTES_REQUIRED','El gateway requiere rutas explícitas.');
    this.authentication=new AuthenticationPolicy(req=>forward.context(req),secretProvider);
    this.authorization=new AuthorizationPolicy();
    this.routes=operations.map(operation=>new RouteDefinition(operation,new ServiceTarget(serviceOwner(operation[0]),forward),[this.authentication,this.authorization,new RequestContractPolicy()])).sort((a,b)=>b.specificity-a.specificity);
  }
  install(app) {
    for (const route of this.routes) app[route.method](`/api/v1${route.path}`,(req,res)=>route.execute(req,res));
  }
  // Descarta las cabeceras con las que el navegador podría intentar cambiar su identidad o rol.
  static stripUntrustedIdentity(req) {
    for (const name of Object.keys(req.headers)) if (/^x-(?:user-|client-|sandwich-|request-id$)/i.test(name)) delete req.headers[name];
  }
}
