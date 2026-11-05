import s01 from './services/s01-consultar-catalogo.js';
import s02 from './services/s02-iniciar-sesion.js';
import s03 from './services/s03-consultar-sesion.js';
import s04 from './services/s04-registrar-cliente.js';
import s05 from './services/s05-solicitar-recuperacion.js';
import s06 from './services/s06-cotizar-pedido.js';
import s07 from './services/s07-registrar-pedido.js';
import s08 from './services/s08-iniciar-pago.js';
import s09 from './services/s09-consultar-reporte.js';
import s10 from './services/s10-agregar-producto.js';
import s11 from './services/s11-actualizar-producto.js';
import s12 from './services/s12-validar-correo.js';
import s13 from './services/s13-confirmar-pago.js';
import s14 from './services/s14-emitir-boleta.js';
import s15 from './services/s15-consultar-usuarios.js';
import s16 from './services/s16-crear-usuario.js';
import s17 from './services/s17-actualizar-usuario.js';
import s18 from './services/s18-anular-compra.js';
import s19 from './services/s19-consultar-cola-despacho.js';
import s20 from './services/s20-obtener-orden-despacho.js';

// Lista explícita: no hay redirección genérica ni CRUD destructivo implícito.
export const routes = [
  ['S01', 'get', '/products', s01],
  ['S02', 'post', '/session', s02, 'anonymous'],
  ['S03', 'get', '/session', s03],
  ['S04', 'post', '/clients', s04, 'anonymous'],
  ['S05', 'post', '/password-recovery-requests', s05, 'anonymous'],
  ['S06', 'post', '/order-quotes', s06, ['client']],
  ['S07', 'post', '/orders', s07, ['client']],
  ['S08', 'post', '/payments', s08, ['client']],
  ['S09', 'get', '/sales-reports', s09, ['administrator', 'owner']],
  ['S10', 'post', '/products', s10, ['administrator', 'owner']],
  ['S11', 'put', '/products/:productId', s11, ['administrator', 'owner']],
  ['S12', 'post', '/internal/email-validations', s12, 'email'],
  ['S13', 'post', '/payments/:paymentId/confirmation', s13, 'payment'],
  ['S14', 'post', '/sales/:saleId/receipt', s14, 'receipt'],
  ['S15', 'get', '/users', s15, ['administrator']],
  ['S16', 'post', '/users', s16, ['administrator']],
  ['S17', 'put', '/users/:userId', s17, ['administrator']],
  ['S18', 'put', '/orders/:orderId/cancellation', s18, ['administrator', 'client']],
  ['S19', 'get', '/dispatch-orders', s19, ['administrator', 'dispatch']],
  ['S20', 'get', '/orders/:orderId/dispatch-note', s20, ['administrator', 'dispatch']]
];
