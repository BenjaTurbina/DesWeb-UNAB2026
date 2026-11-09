import grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { serviceCredentials } from './credentials.js';
import { ApiError,ensure } from '../lib/errors.js';
import { parse,id,oid } from '../lib/validation.js';
import { stockCommand } from '../systems/stock.js';
import { RotatingCertificates } from './certificates.js';
import { checkBulkStock } from './stock-query.js';

const definition=grpc.loadPackageDefinition(loadSync(fileURLToPath(new URL('./subsystems.proto',import.meta.url)),{keepCase:true,longs:String,enums:String,defaults:false,oneofs:true})).sandwichdv;
export const grpcPorts=base=>({inventory:base+12,dispatch:base+15});
const lines=z.array(z.strictObject({product_id:id,quantity:z.number().int().min(1).max(99)})).min(1).max(100).refine(items=>new Set(items.map(item=>item.product_id)).size===items.length);
const tokenMetadata=async(actor,target,method)=>{
  const metadata=new grpc.Metadata(); metadata.set('authorization','Bearer '+(await serviceCredentials(actor)).issue(target,'/grpc/'+method)); return metadata;
};
function grpcFailure(error) {
  const metadata=new grpc.Metadata(); metadata.set('sandwich-error-code',String(error.code || 'PRIVATE_SERVICE_UNAVAILABLE')); metadata.set('sandwich-http-status',String(error.status || 503));
  if (error.code === 112 || error.hasErrorLabel?.('TransientTransactionError')) metadata.set('sandwich-retryable-conflict', 'true');
  const codes={400:grpc.status.INVALID_ARGUMENT,422:grpc.status.INVALID_ARGUMENT,401:grpc.status.UNAUTHENTICATED,403:grpc.status.PERMISSION_DENIED,404:grpc.status.NOT_FOUND,429:grpc.status.RESOURCE_EXHAUSTED,503:grpc.status.UNAVAILABLE,504:grpc.status.DEADLINE_EXCEEDED};
  return {code:codes[error.status] ?? grpc.status.FAILED_PRECONDITION,details:error.status?error.message:'No se pudo completar el contrato privado.',metadata};
}
// Comprueba que la credencial y el certificado correspondan al servicio que llama.
async function authorize(call,target,method,allowed) {
  const value=call.metadata.get('authorization')[0];
  ensure(typeof value==='string' && value.startsWith('Bearer '),401,'PRIVATE_SERVICE_AUTHENTICATION_REQUIRED','Se requiere una identidad técnica privada.');
  const claims=(await serviceCredentials(target)).verify(value.slice(7),target,'/grpc/'+method);
  const peer=call.getAuthContext().sslPeerCertificate;
  ensure(peer?.subject?.CN===`${claims.iss}.sandwichdv.internal`,401,'PRIVATE_SERVICE_AUTHENTICATION_REQUIRED','El certificado no corresponde a la identidad técnica.');
  ensure(allowed.includes(claims.iss),403,'SERVICE_SCOPE_DENIED','El emisor no puede utilizar este contrato.');
  ensure(!call.cancelled,504,'PRIVATE_SERVICE_TIMEOUT','La llamada privada fue cancelada.');
}
function delay(ms,call) {
  return new Promise(resolve=>{
    const done=()=>{clearTimeout(timer);call.removeListener('cancelled',done);resolve();};
    const timer=setTimeout(done,ms);call.once('cancelled',done);
  });
}
// Prepara las consultas de stock y el envío continuo de eventos de cocina entre servicios.
export async function createGrpcServer({name,db,base}) {
  if(!['inventory','dispatch'].includes(name)) return null;
  const server=new grpc.Server({'grpc.max_receive_message_length':65536,'grpc.max_send_message_length':65536,'grpc.keepalive_time_ms':10000,'grpc.keepalive_timeout_ms':3000});
  let activeStreams=0;
  if(name==='inventory') server.addService(definition.InventoryService.service,{
    CheckBulkStock:async(call,callback)=>{
      try {
        await authorize(call,name,'CheckBulkStock',['orders']);
        const response=await checkBulkStock(db,call.request,()=>call.cancelled);
        if(!call.cancelled) callback(null,response);
      } catch(error) { if(!call.cancelled) callback(grpcFailure(error)); }
    },
    ReserveStock:async(call,callback)=>{
      try {
        await authorize(call,name,'ReserveStock',['orders']);
        const input=parse(z.strictObject({quote_id:id,order_id:id,branch_id:id,items:lines,transaction_ticket:z.string().regex(/^[a-f\d]{64}$/),idempotency_key:z.uuidv4(),expires_at:z.iso.datetime()}),call.request);
        const reserved=await stockCommand(db,{operation:'reserve',orderId:oid(input.order_id),branchId:oid(input.branch_id),items:input.items.map(line=>({productId:oid(line.product_id),quantity:line.quantity})),expiresAt:new Date(input.expires_at)},{ticket:input.transaction_ticket});
        if(!call.cancelled) callback(null,{reservation_id:reserved._id.toHexString(),status:reserved.status});
      } catch(error) { if(!call.cancelled) callback(grpcFailure(error)); }
    }
  });
  if(name==='dispatch') server.addService(definition.DispatchService.service,{
    StreamKitchenQueue:async call=>{
      let counted=false;
      try {
        await authorize(call,name,'StreamKitchenQueue',['graphql']);
        ensure(activeStreams<32,429,'STREAM_LIMIT','Se alcanzó el límite de conexiones de cocina.');
        activeStreams++;counted=true;
        const input=parse(z.strictObject({branch_id:id.optional(),last_event_id:z.string().regex(/^\d{1,16}$/).optional()}),call.request);
        let last=Number(input.last_event_id || 0);
        if(!last && !call.cancelled) call.write({event_id:'0',type:'RESET'});
        const endAt=Date.now()+29000;
        while(!call.cancelled && Date.now()<endAt) {
          await authorize(call,name,'StreamKitchenQueue',['graphql']);
          const events=await db.collection('dispatchEvents').find({sequence:{$gt:last},...(input.branch_id?{branchId:oid(input.branch_id)}:{})}).sort({sequence:1}).limit(30).toArray();
          for(const event of events) {
            if(call.cancelled) break;
            const ready=call.write({event_id:String(event.sequence),type:event.type,order_id:event.orderId.toHexString(),branch_id:event.branchId.toHexString(),number:event.number});
            last=event.sequence;
            if(!ready) await new Promise((resolve,reject)=>{
              const timer=setTimeout(()=>{reject(new ApiError(504,'STREAM_SLOW_CONSUMER','El consumidor no libera su buffer.'));done();},2000);
              const done=()=>{clearTimeout(timer);call.removeListener('drain',done);call.removeListener('cancelled',done);resolve();};
              call.once('drain',done);call.once('cancelled',done);
            });
          }
          await delay(350,call);
        }
        if(!call.cancelled) call.end();
      } catch(error) { if(!call.cancelled) call.destroy(grpcFailure(error)); }
      finally {if(counted) activeStreams--;}
    }
  });
  const certificates=new RotatingCertificates(await serviceCredentials(name));
  const credentials=grpc.experimental.createCertificateProviderServerCredentials(certificates,certificates,true);
  try {await new Promise((resolve,reject)=>server.bindAsync(`127.0.0.1:${grpcPorts(base)[name]}`,credentials,(error)=>error?reject(error):resolve()));}
  catch(error) {certificates.close();throw error;}
  return {port:grpcPorts(base)[name],close:()=>new Promise(resolve=>{certificates.close();const timer=setTimeout(()=>{server.forceShutdown();resolve();},1500);server.tryShutdown(()=>{clearTimeout(timer);resolve();});})};
}

export function grpcAdapter(actor,base) {
  const clients=new Map();
  async function client(target) {
    const tls=(await serviceCredentials(actor)).tls(),existing=clients.get(target);
    if(existing?.kid===tls.kid) return existing.client;
    existing?.client.close();
    const type=target==='inventory'?definition.InventoryService:definition.DispatchService;
    const value=new type(`127.0.0.1:${grpcPorts(base)[target]}`,grpc.credentials.createSsl(tls.ca,tls.key,tls.cert),{'grpc.max_receive_message_length':65536,'grpc.max_send_message_length':65536,'grpc.keepalive_time_ms':10000,'grpc.keepalive_timeout_ms':3000,'grpc.ssl_target_name_override':`${target}.sandwichdv.internal`,'grpc.default_authority':`${target}.sandwichdv.internal`});
    clients.set(target,{kid:tls.kid,client:value});return value;
  }
  async function unary(method,input,timeoutMs) {
    const connection=await client('inventory'),metadata=await tokenMetadata(actor,'inventory',method);
    return new Promise((resolve,reject)=>connection[method](input,metadata,{deadline:Date.now()+timeoutMs},(error,value)=>{
      if(!error) return resolve(value);
      const status=error.code===grpc.status.DEADLINE_EXCEEDED?504:Number(error.metadata?.get('sandwich-http-status')[0]) || (error.code===grpc.status.UNAUTHENTICATED?401:503);
      const failure = new ApiError(status,error.metadata?.get('sandwich-error-code')[0] || (status===504?'PRIVATE_SERVICE_TIMEOUT':'PRIVATE_SERVICE_UNAVAILABLE'),status===504?'El sistema de inventario excedió el plazo disponible.':'No se pudo completar la operación de inventario.');
      if (error.metadata?.get('sandwich-retryable-conflict')[0] === 'true') { failure.errorLabels = ['TransientTransactionError']; failure.hasErrorLabel = label => failure.errorLabels.includes(label); }
      reject(failure);
    }));
  }
  return {
    async checkStock({items,branchId,ticket}) { return unary('CheckBulkStock',{items:items.map(line=>({product_id:line.productId.toHexString(),quantity:line.quantity})),branch_id:branchId.toHexString(),...(ticket?{transaction_ticket:ticket}:{})},800); },
    async reserve(input) { return unary('ReserveStock',{quote_id:input.quoteId.toHexString(),order_id:input.orderId.toHexString(),branch_id:input.branchId.toHexString(),items:input.items.map(line=>({product_id:line.productId.toHexString(),quantity:line.quantity})),transaction_ticket:input.ticket,idempotency_key:input.idempotencyKey,expires_at:input.expiresAt.toISOString()},1000); },
    async kitchenStream({branchId,lastEventId}={}) { const connection=await client('dispatch'); return connection.StreamKitchenQueue({...branchId?{branch_id:branchId}:{},...lastEventId?{last_event_id:lastEventId}:{}},await tokenMetadata(actor,'dispatch','StreamKitchenQueue'),{deadline:Date.now()+30000}); },
    close() { for(const {client} of clients.values()) client.close();clients.clear(); }
  };
}
