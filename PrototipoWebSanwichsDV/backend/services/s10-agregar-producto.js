import { parse, productEditable } from '../lib/validation.js';
import { ensure, result } from '../lib/errors.js';
import { productDTO } from '../lib/dto.js';
import { processImage, nextCatalogOrder } from '../domain/catalog.js';

export default async function agregarProducto(ctx) {
  const data = parse(productEditable, ctx.req.body);
  ensure(!('id' in data.image), 422, 'VALIDATION_ERROR', 'Un producto nuevo requiere una imagen nueva.');
  const image = await processImage(ctx, data.image);
  const product = { ...data, image, displayOrder: await nextCatalogOrder(ctx.db), createdAt: new Date(), updatedAt: new Date() };
  const inserted = await ctx.db.collection('products').insertOne(product);
  return result({ product: productDTO({ ...product, _id: inserted.insertedId }, true) }, 201);
}
