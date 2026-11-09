// Prepara las rutas de los comprobantes y comprueba los enlaces recibidos.
export const receiptPath=id=>`/documents/receipts/${id.toHexString?.() || id}`;
export function receiptLink(value) {
  if(typeof value==='string' && /^\/documents\/receipts\/[a-f\d]{24}$/i.test(value)) return value;
  try {const url=new URL(value);return url.protocol==='https:' && !url.username && !url.password?url.href:null;} catch {return null;}
}
