export const sid = value => value?.toHexString?.() || value;
// Prepara los campos de respuesta; los datos administrativos se agregan solo cuando corresponde.
export function productDTO(product, admin = false) {
  const result = { id: sid(product._id), name: product.name, description: product.description, price: product.price, category: product.category, tags: product.tags, available: product.available, image: { url: product.image.url } };
  if (admin) Object.assign(result, { visible: product.visible, displayOrder: product.displayOrder, image: { ...result.image, id: sid(product.image.id) }, createdAt: product.createdAt, updatedAt: product.updatedAt });
  return result;
}
export const teamDTO = user => ({ id: sid(user._id), name: user.name, email: user.email, role: user.role, active: user.active, activationStatus: user.activationStatus, emailVerified: user.emailVerified });
export const sessionDTO = (user, client) => ({ id: sid(user._id), name: user.name, email: user.email, role: user.role, emailVerified: user.emailVerified, address: client?.address || null, ...(client ? { phone: client.phone } : {}) });
export const linesDTO = items => items.map(({ productId, name, quantity, unitPrice, discount, lineTotal }) => ({ productId: sid(productId), name, quantity, unitPrice, discount, lineTotal }));
export const orderDTO = order => ({ id: sid(order._id), number: order.number, status: order.status, items: linesDTO(order.items), delivery: order.delivery, totals: order.amounts, receivedAt: order.receivedAt });
export const paymentDTO = payment => ({ id: sid(payment._id), orderId: sid(payment.orderId), status: payment.status, amount: payment.amount, currency: payment.currency, provider: payment.provider });
export const saleDTO = sale => sale ? ({ id: sid(sale._id), number: sale.number, orderId: sid(sale.orderId), total: sale.total, currency: sale.currency, cashRegisterId: sid(sale.cashRegisterId), cashierId: sid(sale.cashierId) }) : null;
export const destination = order => order.delivery.method === 'delivery' ? [order.delivery.address?.street,order.delivery.address?.apartment,order.delivery.address?.commune].filter(Boolean).join(', ') || 'Dirección eliminada por retención' : order.delivery.branchName;
