import { z } from 'zod';
import { parse,registration,email,password,quoteInput,filters,period,productEditable,userEditable,text,id } from '../lib/validation.js';
import { ensure } from '../lib/errors.js';

// Define el tiempo de espera y la credencial interna que necesita cada operación.
export const routeControls=Object.freeze({
  A10:{timeoutMs:10000,credential:'clients-write-token'},
  S01:{timeoutMs:3000,credential:'inventory-read-token'},
  S02:{timeoutMs:5000,credential:'clients-auth-key'}, S03:{timeoutMs:1500,credential:'gateway-internal-jwt'},
  S04:{timeoutMs:10000,credential:'clients-write-token'}, S05:{timeoutMs:3000,credential:'clients-write-token'},
  S06:{timeoutMs:10000,credential:'orders-service-token'}, S07:{timeoutMs:15000,credential:'orders-service-token'},
  S08:{timeoutMs:40000,credential:'payments-service-token'}, S09:{timeoutMs:5000,credential:'analytics-read-token'},
  S10:{timeoutMs:10000,credential:'inventory-write-token'}, S11:{timeoutMs:10000,credential:'inventory-write-token'},
  S12:{timeoutMs:7000,credential:'email-service-token',internal:true}, S13:{timeoutMs:15000,credential:'payment-service-token',internal:true},
  S14:{timeoutMs:15000,credential:'billing-service-token'}, S15:{timeoutMs:3000,credential:'clients-admin-token'},
  S16:{timeoutMs:5000,credential:'clients-admin-token'}, S17:{timeoutMs:5000,credential:'clients-admin-token'},
  S18:{timeoutMs:10000,credential:'orders-service-token'}, S19:{timeoutMs:2000,credential:'dispatch-service-token'},
  S20:{timeoutMs:2000,credential:'dispatch-service-token'},
  S21:{timeoutMs:3000,credential:'inventory-read-token'},
  S22:{timeoutMs:5000,credential:'inventory-write-token'}
});
const schemas={
  S02:z.strictObject({email,password}), S04:registration, S05:z.strictObject({email}), S06:quoteInput,
  S07:z.strictObject({quoteId:id}), S08:z.strictObject({orderId:id,paymentMethod:z.enum(['card','webpay'])}),
  S22:z.strictObject({branchId:id,productId:id,delta:z.number().int().min(-10000).max(10000).refine(value=>value!==0)}),
  S10:productEditable,S11:productEditable,S16:userEditable,S17:userEditable,S18:z.strictObject({reason:text(5,300)})
};
const querySchemas={S01:filters.products,S09:filters.reports,S15:filters.users,S19:filters.dispatch,S21:z.strictObject({branchId:id})};
export class RequestContractPolicy {
  async apply({req,route}) {
    const service=route.service;
    if(schemas[service]) req.body=parse(schemas[service],req.body);
    if(querySchemas[service]) {
      const query=parse(querySchemas[service],req.query,'query');
      if(service==='S09') period(query.from,query.to);
    }
    if(['S07','S08','S14'].includes(service)) parse(z.uuidv4(),req.get('Idempotency-Key'),'header');
    if(['S10','S11'].includes(service) && req.body.image.dataBase64) ensure(Buffer.byteLength(req.body.image.dataBase64,'base64')<=2*1024*1024,413,'PAYLOAD_TOO_LARGE','La imagen supera 2 MiB.');
  }
}
