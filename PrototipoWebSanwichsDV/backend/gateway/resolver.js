// Comprueba el acceso antes de consultar un servicio y prepara los errores de GraphQL.
import { GraphQLError } from 'graphql';
import { operationPolicies } from '../access/policies.js';
import { AuthenticationPolicy,AuthorizationPolicy } from './policies.js';

export class Resolver {
  constructor({service,authentication,adapter,pathname,project,resolve,deadlineMs=1800}) { Object.assign(this,{service,authentication,adapter,pathname,project,resolve,deadlineMs}); this.authorization=new AuthorizationPolicy(); }
  async execute(args,requestContext) {
    const request=requestContext.req;
    const req={method:'GET',cookies:request.cookies,query:{},requestId:request.requestId,get:name=>request.get(name)};
    const context={req,route:{service:this.service,policy:operationPolicies[this.service]},requestContext,signal:requestContext.signal?AbortSignal.any([requestContext.signal,AbortSignal.timeout(this.deadlineMs)]):AbortSignal.timeout(this.deadlineMs),deadlineMs:this.deadlineMs};
    try {
      await this.authentication.apply(context); await this.authorization.apply(context);
      if(this.resolve) return await this.resolve(args,context);
      const response=await this.adapter.get(this.pathname(args),context);
      return this.project(response);
    } catch (error) {
      throw new GraphQLError(error.status ? error.message : 'No se pudo completar la consulta.',{extensions:{code:error.code || 'QUERY_FAILED',status:error.status || 503}});
    }
  }
}
export function resolverAuthentication(resolveContext) { return new AuthenticationPolicy(resolveContext); }
