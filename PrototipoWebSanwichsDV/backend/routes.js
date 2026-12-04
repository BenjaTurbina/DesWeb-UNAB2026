import s01 from './services/publico/s01-consultar-catalogo.js';
import s02 from './services/publico/s02-iniciar-sesion.js';
import s03 from './services/publico/s03-consultar-sesion.js';
import s04 from './services/publico/s04-registrar-cliente.js';
import s05 from './services/publico/s05-solicitar-recuperacion.js';
import s06 from './services/cliente/s06-cotizar-pedido.js';
import s07 from './services/cliente/s07-registrar-pedido.js';
import s08 from './services/cliente/s08-iniciar-pago.js';
import s09 from './services/administracion/s09-consultar-reporte.js';
import s10 from './services/administracion/s10-agregar-producto.js';
import s11 from './services/administracion/s11-actualizar-producto.js';
import s12 from './services/interno/s12-validar-correo.js';
import s13 from './services/interno/s13-confirmar-pago.js';
import s14 from './services/caja/s14-emitir-boleta.js';
import s15 from './services/administracion/s15-consultar-usuarios.js';
import s16 from './services/administracion/s16-crear-usuario.js';
import s17 from './services/administracion/s17-actualizar-usuario.js';
import s18 from './services/administracion/s18-anular-compra.js';
import s19 from './services/despacho/s19-consultar-cola-despacho.js';
import s20 from './services/despacho/s20-obtener-orden-despacho.js';
import s21 from './services/administracion/s21-consultar-stock.js';
import s22 from './services/administracion/s22-ajustar-stock.js';
import { withPolicies } from './access/policies.js';

// Relaciona cada dirección de la API con el servicio que la atiende.
export const routes = withPolicies([
  ['S01', 'get', '/products', s01],
  ['S02', 'post', '/session', s02],
  ['S03', 'get', '/session', s03],
  ['S04', 'post', '/clients', s04],
  ['S05', 'post', '/password-recovery-requests', s05],
  ['S06', 'post', '/order-quotes', s06],
  ['S07', 'post', '/orders', s07],
  ['S08', 'post', '/payments', s08],
  ['S09', 'get', '/sales-reports', s09],
  ['S10', 'post', '/products', s10],
  ['S11', 'put', '/products/:productId', s11],
  ['S12', 'post', '/internal/email-validations', s12],
  ['S13', 'post', '/payments/:paymentId/confirmation', s13],
  ['S14', 'post', '/sales/:saleId/receipt', s14],
  ['S15', 'get', '/users', s15],
  ['S16', 'post', '/users', s16],
  ['S17', 'put', '/users/:userId', s17],
  ['S18', 'put', '/orders/:orderId/cancellation', s18],
  ['S19', 'get', '/dispatch-orders', s19],
  ['S20', 'get', '/orders/:orderId/dispatch-note', s20],
  ['S21', 'get', '/inventory', s21],
  ['S22', 'post', '/inventory/adjustments', s22]
]);
