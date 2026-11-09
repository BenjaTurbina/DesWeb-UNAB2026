import { sessionContext,requireRoles } from '../lib/security.js';
import { oid } from '../lib/validation.js';
import { ensure } from '../lib/errors.js';
import { receiptLink } from '../lib/receipt-links.js';
import { receiptHtml } from './test-receipts.js';

export function receiptRoutes(app,{db,resolveSession}) {
  app.get('/documents/receipts/:receiptId',async(req,res)=>{
    const ctx=resolveSession?await resolveSession(req):await sessionContext(req,res,db);
    requireRoles(ctx,['client','cashier','administrator','owner']);
    const receipt=await db.collection('receipts').findOne({_id:oid(req.params.receiptId)});
    ensure(receipt,404,'RESOURCE_NOT_FOUND','El comprobante no está disponible.');
    const sale=await db.collection('sales').findOne({_id:receipt.saleId}),order=sale && await db.collection('orders').findOne({_id:sale.orderId});
    // El cliente consulta su propia compra y el cajero las ventas de su caja.
    const allowed=['administrator','owner'].includes(ctx.user.role) || ctx.user.role==='cashier' && sale?.cashierId?.equals(ctx.user._id) || ctx.user.role==='client' && order?.clientId?.equals(ctx.user._id);
    ensure(allowed,404,'RESOURCE_NOT_FOUND','El comprobante no está disponible.');
    res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
    if(receipt.provider!=='local_test') {
      const link=receiptLink(receipt.documentUrl);ensure(link?.startsWith('https:'),404,'RESOURCE_NOT_FOUND','El documento todavía no está disponible.');return res.redirect(303,link);
    }
    res.type('html').send(receiptHtml(receipt,{cancelled:order?.status==='cancelled'}));
  });
}
