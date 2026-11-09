// Genera el comprobante de prueba a partir de la venta y prepara sus versiones para correo y pantalla.
import { ObjectId } from 'mongodb';
import { config } from '../config.js';
import { ensure } from '../lib/errors.js';
import { receiptPath } from '../lib/receipt-links.js';

export const localReceiptsEnabled=()=>process.env.RECEIPT_PROVIDER==='local_test' && !config.production;
export const receiptEmailEnabled=()=>process.env.RECEIPT_EMAIL_DELIVERY_ENABLED===undefined?process.env.INTEGRATION_DELIVERY_ENABLED==='true':process.env.RECEIPT_EMAIL_DELIVERY_ENABLED==='true';
export const disclaimer='COMPROBANTE DE PRUEBA — SIN VALIDEZ TRIBUTARIA';
const money=value=>new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP',maximumFractionDigits:0}).format(value);
const escape=value=>String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const date=value=>new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Santiago'}).format(new Date(value));

// Comprueba que la venta corresponda al pedido y guarda el detalle del comprobante.
export function testReceipt(sale,order) {
  ensure(localReceiptsEnabled(),503,'INTEGRATION_NOT_CONFIGURED','La emisión de comprobantes de prueba no está habilitada.');
  ensure(order && sale.orderId.equals(order._id) && sale.total===order.amounts.total,409,'RECEIPT_SALE_INVALID','La venta y el pedido no coinciden.');
  const _id=new ObjectId();
  return {_id,saleId:sale._id,orderId:order._id,number:'PRUEBA-'+sale._id.toHexString().toUpperCase(),total:sale.total,issuedAt:new Date(),provider:'local_test',documentUrl:receiptPath(_id),emailStatus:'queued',snapshot:{orderNumber:order.number,items:order.items.map(({name,quantity,unitPrice,discount,lineTotal})=>({name,quantity,unitPrice,discount:discount || 0,lineTotal})),subtotal:order.amounts.subtotal,discount:order.amounts.discount || 0,deliveryFee:order.amounts.deliveryFee || 0,total:sale.total,currency:'CLP'}};
}

// Prepara el texto del comprobante que se incluirá en el correo.
export function receiptText(receipt) {
  const snapshot=receipt.snapshot;
  return ['SandwichDV',disclaimer,`Comprobante: ${receipt.number}`,`Pedido: ${snapshot.orderNumber}`,`Emisión: ${date(receipt.issuedAt)}`,'',...snapshot.items.map(line=>`${line.quantity} × ${line.name}: ${money(line.lineTotal)}`),'',`Subtotal: ${money(snapshot.subtotal)}`,`Descuento: ${money(snapshot.discount)}`,`Entrega: ${money(snapshot.deliveryFee)}`,`TOTAL: ${money(snapshot.total)}`,'','Documento generado para un proyecto académico. No acredita una operación tributaria.',`Ver en la aplicación (requiere iniciar sesión): ${new URL(receipt.documentUrl,config.origin).href}`].join('\n');
}

// Prepara la página del comprobante para consultarlo o imprimirlo.
export function receiptHtml(receipt,{cancelled=false}={}) {
  const snapshot=receipt.snapshot;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(receipt.number)} · SandwichDV</title><style>
  *{box-sizing:border-box}body{margin:0;background:#edf5fa;color:#18364c;font:16px/1.5 system-ui,sans-serif}.receipt{max-width:800px;margin:36px auto;background:white;border:1px solid #dce7ed;border-radius:18px;overflow:hidden}header{background:#0b2b6b;color:white;padding:28px 32px}h1{margin:0;font-size:30px}header p{margin:6px 0 0}.notice{padding:14px 24px;background:#fff0d7;color:#543300;font-weight:700;text-align:center}.content{padding:28px 32px}.meta{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;margin-bottom:20px}.meta p{margin:0;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}th,td{padding:12px 8px;text-align:left;border-bottom:1px solid #dce7ed}th:last-child,td:last-child{text-align:right}td:first-child{overflow-wrap:anywhere}.totals{max-width:320px;margin:24px 0 0 auto}.totals p{display:flex;justify-content:space-between;gap:12px;margin:8px 0}.total{border-top:2px solid #e6a12d;padding-top:12px;font-size:20px;font-weight:700}.actions{display:flex;gap:12px;flex-wrap:wrap;margin:24px 0 0}button,a{font:inherit}button{border:0;border-radius:24px;padding:10px 20px;background:#eeae35;color:#0b2b6b;cursor:pointer;font-weight:700}a{color:#0b2b6b;padding:10px}footer{font-size:13px;color:#607586;margin-top:24px}@media(max-width:600px){.receipt{margin:12px;border-radius:12px}header,.content{padding:20px}th,td{padding:10px 4px;font-size:14px}}@media print{body{background:white}.receipt{margin:0;border:0;max-width:none}.actions{display:none}header{background:white;color:#0b2b6b}.notice{border:2px solid #543300}}
  </style><script src="/boleta.js" defer></script></head><body><main class="receipt"><header><h1>SandwichDV</h1><p>Comprobante de compra de prueba</p></header><div class="notice">${disclaimer}</div><div class="content"><div class="meta"><p><strong>${escape(receipt.number)}</strong><br>Pedido ${escape(snapshot.orderNumber)}</p><p>${escape(date(receipt.issuedAt))}</p></div>${cancelled?'<p class="notice">Pedido anulado. Este comprobante conserva el registro del pago de prueba.</p>':''}<table><thead><tr><th scope="col">Producto</th><th scope="col">Cantidad</th><th scope="col">Precio unitario</th><th scope="col">Importe</th></tr></thead><tbody>${snapshot.items.map(line=>`<tr><td>${escape(line.name)}</td><td>${line.quantity}</td><td>${money(line.unitPrice)}</td><td>${money(line.lineTotal)}</td></tr>`).join('')}</tbody></table><div class="totals"><p><span>Subtotal</span><span>${money(snapshot.subtotal)}</span></p><p><span>Descuento</span><span>− ${money(snapshot.discount)}</span></p><p><span>Entrega</span><span>${money(snapshot.deliveryFee)}</span></p><p class="total"><span>Total</span><span>${money(snapshot.total)}</span></p></div><div class="actions"><button type="button" id="receiptPrint">Imprimir o guardar PDF</button><a href="/Pedir.html">Volver a la tienda</a></div></div></main></body></html>`;
}
