import { parse, productEditable } from '../../lib/validation.js';
import { ensure, result } from '../../lib/errors.js';
import { productDTO } from '../../lib/dto.js';
import { processImage, nextCatalogOrder } from '../../domain/catalog.js';
import { transaction } from '../../db.js';
import { auditChange } from '../../access/audit.js';

export default async function agregarProducto(ctx) {
  const data = parse(productEditable, ctx.req.body);
  ensure(!('id' in data.image), 422, 'VALIDATION_ERROR', 'Un producto nuevo requiere una imagen nueva.');
  // Procesa la imagen y asigna el orden en que aparecerá el producto en el catálogo.
  const image = await processImage(ctx, data.image);
  const product = { ...data, image, displayOrder: await nextCatalogOrder(ctx.db), createdAt: new Date(), updatedAt: new Date() };
  return transaction(ctx, async session => {
    const inserted = await ctx.db.collection('products').insertOne(product, { session });
    await auditChange(ctx, 'S10', inserted.insertedId, ['name', 'description', 'price', 'category', 'tags', 'visible', 'available', 'image'], session);
    return result({ product: productDTO({ ...product, _id: inserted.insertedId }, true) }, 201);
  });
}
