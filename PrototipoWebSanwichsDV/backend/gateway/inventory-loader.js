import DataLoader from 'dataloader';
import { SubsystemAdapter } from './subsystem-adapter.js';
export function inventoryLoader(transport,context) {
  const adapter=new SubsystemAdapter('inventory',transport);
  // Agrupa los productos de una consulta y devuelve los resultados en el orden solicitado.
  return new DataLoader(async ids=>{
    const response=await adapter.get('/api/v1/products/lookup?'+new URLSearchParams({ids:ids.join(',')}),{...context,deadlineMs:1200});
    const byId=new Map(response.data.map(product=>[product.id,product]));return ids.map(id=>byId.get(id) || null);
  },{maxBatchSize:100});
}
