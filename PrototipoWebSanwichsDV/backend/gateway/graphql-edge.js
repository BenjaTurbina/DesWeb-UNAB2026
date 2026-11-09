// Comprueba el acceso y la consulta antes de enviarla al servidor de GraphQL.
import express from 'express';
import { AuthenticationPolicy,AuthorizationPolicy,RateLimitPolicy } from './policies.js';
import { operationPolicies } from '../access/policies.js';
import { Schema } from './schema.js';
import { ensure } from '../lib/errors.js';
export function installGraphQLEdge(app,forward) {
  const authentication=new AuthenticationPolicy(req=>forward.context(req)),authorization=new AuthorizationPolicy(),schema=new Schema();
  app.post('/graphql',new RateLimitPolicy({limit:60}).middleware(),express.json({limit:'32kb'}),async(req,res)=>{
    const context={req,res,route:{service:'A01',policy:operationPolicies.A01,controls:{timeoutMs:2500}}};
    await authentication.apply(context);await authorization.apply(context);
    ensure(req.body && Object.keys(req.body).every(key=>['query','variables','operationName'].includes(key)),400,'GRAPHQL_QUERY_INVALID','La consulta no es válida.');
    schema.prepare(req.body.query,req.body.operationName);
    return forward('graphql',req,res,context);
  });
}
