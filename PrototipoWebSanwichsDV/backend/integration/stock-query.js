import { z } from 'zod';
import { ensure } from '../lib/errors.js';
import { parse, id, oid, orderQuantity } from '../lib/validation.js';

const lines=z.array(z.strictObject({product_id:id,quantity:orderQuantity})).min(1).max(100).refine(items=>new Set(items.map(item=>item.product_id)).size===items.length);
export async function checkBulkStock(db, raw, cancelled=()=>false) {
  const input=parse(z.strictObject({items:lines,branch_id:id,transaction_ticket:z.string().max(64).optional()}),raw);
  const options=input.transaction_ticket?{session:{ticket:input.transaction_ticket}}:{};
  const check=()=>ensure(!cancelled(),504,'PRIVATE_SERVICE_TIMEOUT','La consulta fue cancelada.');
  check();
  const queries = [
    () => db.collection('branches').findOne({_id:oid(input.branch_id),active:true},options),
    () => db.collection('products').find({_id:{$in:input.items.map(line=>oid(line.product_id))},visible:true,available:true},options).toArray(),
    () => db.collection('inventoryLevels').find({_id:{$in:input.items.map(line=>`${input.branch_id}:${line.product_id}`)}},options).toArray()
  ];
  // Consulta los productos en paralelo cuando son lecturas independientes.
  // Dentro de una transacción, las consultas se realizan una por una.
  const values = [];
  if (input.transaction_ticket) { for (const query of queries) { check(); values.push(await query()); } }
  else values.push(...await Promise.all(queries.map(query => query())));
  const [branch, products, levels] = values;
  ensure(branch,422,'REFERENCE_INVALID','La sucursal no está disponible.');check();
  const byId=new Map(products.map(product=>[product._id.toHexString(),product])),byLevel=new Map(levels.map(level=>[level._id,level]));
  const items=input.items.map(line=>{
    const product=byId.get(line.product_id),level=byLevel.get(`${input.branch_id}:${line.product_id}`);
    const availableQuantity=product && level ? level.quantity : 0;
    return {product_id:line.product_id,name:product?.name || '',unit_price:product?.price || 0,available:Boolean(product && level && availableQuantity>=line.quantity),available_quantity:availableQuantity};
  });
  return {items,all_available:items.every(item=>item.available),verified_at_unix:String(Math.floor(Date.now()/1000))};
}
