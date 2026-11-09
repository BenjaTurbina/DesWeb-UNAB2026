import express from 'express';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { execute } from 'graphql';
import { z } from 'zod';
import { ApiError,ensure } from '../lib/errors.js';
import { parse } from '../lib/validation.js';
import { authenticate,createTransport } from '../systems/transport.js';
import { ApiGateway } from './api-gateway.js';
import { Schema } from './schema.js';
import { Resolver,resolverAuthentication } from './resolver.js';
import { SubsystemAdapter } from './subsystem-adapter.js';
import { RateLimitPolicy } from './policies.js';
import { screenResolvers } from './screen-resolvers.js';
import { grpcAdapter } from '../integration/grpc.js';
import { kitchenStreamRoute } from './kitchen-stream.js';
import { SecretProvider } from './secret-provider.js';
import { requestLogger } from '../privacy/logging.js';

export class GraphQLGateway {
  constructor({transport}) {
    this.transport=transport;this.schema=new Schema();
    const authentication=resolverAuthentication(req=>typeof req.cookies?.sid === 'string' ? transport.rpc('clients','/internal/access-context',{sid:req.cookies.sid}) : {user:null,session:null});
    this.resolvers={
      catalog:new Resolver({service:'S01',authentication,adapter:new SubsystemAdapter('inventory',transport),pathname:args=>'/api/v1/products?'+new URLSearchParams(Object.entries(args).filter(([,value])=>value!==undefined && value!==null)),project:response=>({data:response.data,meta:response.meta})}),
      order:new Resolver({service:'C02',authentication,adapter:new SubsystemAdapter('orders',transport),pathname:args=>'/api/v1/me/orders/'+encodeURIComponent(args.orderId),project:response=>response.data}),
      ...screenResolvers(transport,authentication)
    };
  }
  async handle(req,res) {
    // Comprueba que la identidad enviada por la entrada siga correspondiendo a la sesión actual.
    const claims=(await SecretProvider.local()).verifyContext(req,'graphql');
    const identity=req.cookies?.sid?await this.transport.rpc('clients','/internal/access-context',{sid:req.cookies.sid}):{user:null};
    ensure((identity.user?._id.toHexString() || null)===claims.userId && (identity.user?.role || null)===claims.role,401,'GATEWAY_IDENTITY_INVALID','La identidad del contexto ya no es válida.');
    req.requestId=claims.requestId;res.set('X-Request-Id',claims.requestId);
    const warnings=[];
    const input=parse(z.strictObject({query:z.string(),variables:z.record(z.string(),z.unknown()).optional(),operationName:z.string().max(100).optional()}),req.body);
    ensure(!input.variables || Object.keys(input.variables).length<=30,400,'GRAPHQL_VARIABLES_LIMIT','La consulta contiene demasiadas variables.');
    const document=this.schema.prepare(input.query,input.operationName);
    const controller=new AbortController();
    let timer;
    try {
      const rootValue=Object.fromEntries(Object.entries(this.resolvers).map(([name,resolver])=>[name,(args,context,info)=>resolver.execute(args,{...context,info})]));
      // La consulta se cancela si supera el tiempo de espera configurado.
      const response=await Promise.race([
        execute({schema:this.schema.definition,document,rootValue,contextValue:{req,signal:controller.signal,warnings,loaders:new Map()},variableValues:input.variables,operationName:input.operationName}),
        new Promise((_,reject)=>{ timer=setTimeout(()=>{controller.abort();reject(new ApiError(504,'GRAPHQL_DEADLINE','La consulta excedió el tiempo disponible.'));},2000); })
      ]);
      res.json({...response,...(warnings.length?{errors:[...(response.errors || []),...warnings]}:{}),requestId:req.requestId});
    } finally { clearTimeout(timer); }
  }
}
export function createPrivateGraphQLGateway({keys,urls}) {
  const transport=createTransport({actor:'graphql',keys,urls}),gateway=new GraphQLGateway({transport}),app=express(),grpc=grpcAdapter('graphql',Number(process.env.SYSTEM_PORT_BASE || 3100));
  app.use(requestLogger);
  app.use(authenticate(keys,['entry'],'graphql'));
  app.get('/internal/health',(req,res)=>res.json({name:'graphql',pid:process.pid,operations:Object.keys(gateway.resolvers)}));
  app.use(cookieParser());
  kitchenStreamRoute(app,{transport,grpc});
  app.use((req,res,next)=>{ if(req.path!=='/graphql') ApiGateway.stripUntrustedIdentity(req); req.requestId=randomUUID(); res.set('Cache-Control','no-store').set('X-Request-Id',req.requestId); next(); });
  app.use('/graphql',new RateLimitPolicy({limit:60}).middleware(),cookieParser(),express.json({limit:'32kb'}));
  app.post('/graphql',(req,res)=>gateway.handle(req,res));
  app.all('/graphql',(req,res)=>res.set('Allow','POST').status(405).json({error:{code:'METHOD_NOT_ALLOWED',message:'Usa POST para consultar el BFF privado.'},requestId:req.requestId}));
  app.use((error,req,res,next)=>res.status(error.status || 400).json({error:{code:error instanceof ApiError ? error.code : 'GRAPHQL_QUERY_INVALID',message:error instanceof ApiError ? error.message : 'La consulta GraphQL no es válida.'},requestId:req.requestId}));
  return {app,gateway,close:()=>grpc.close()};
}
