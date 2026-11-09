import sharp from 'sharp';
import { ObjectId } from 'mongodb';
import { ensure } from '../lib/errors.js';
import { oid } from '../lib/validation.js';

// Asigna un orden a los productos que aún no lo tienen y conserva los que ya están ordenados.
export async function prepareCatalogOrder(db) {
  const products = await db.collection('products').find({}, { projection: { sourceKey: 1, displayOrder: 1 } }).sort({ createdAt: 1, _id: 1 }).toArray();
  let last = Math.max(0, ...products.map(p => p.displayOrder || Number(p.sourceKey?.match(/^html:(\d+)$/)?.[1]) || 0));
  for (const product of products) {
    if (Number.isInteger(product.displayOrder)) continue;
    const displayOrder = Number(product.sourceKey?.match(/^html:(\d+)$/)?.[1]) || ++last;
    await db.collection('products').updateOne({ _id: product._id, displayOrder: { $exists: false } }, { $set: { displayOrder } });
  }
  await db.collection('counters').updateOne({ _id: 'catalog-order' }, { $max: { value: last } }, { upsert: true });
}

export async function nextCatalogOrder(db) {
  const counter = await db.collection('counters').findOneAndUpdate({ _id: 'catalog-order' }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' });
  return counter.value;
}

// Valida el archivo recibido y convierte las imágenes nuevas a WebP para guardarlas en MongoDB.
export async function processImage(ctx, input, product) {
  if ('id' in input) {
    ensure(product && product.image.id.equals(oid(input.id)), 422, 'REFERENCE_INVALID', 'La imagen no pertenece a este producto.');
    return product.image;
  }
  ensure(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.dataBase64), 422, 'VALIDATION_ERROR', 'La imagen Base64 no es válida.');
  const data = Buffer.from(input.dataBase64, 'base64');
  ensure(data.length <= 2 * 1024 * 1024, 413, 'PAYLOAD_TOO_LARGE', 'La imagen supera 2 MiB.');
  let metadata, output;
  try {
    metadata = await sharp(data, { limitInputPixels: 4096 * 4096, animated: false }).metadata();
    const expected = { 'image/jpeg': ['jpeg'], 'image/png': ['png'], 'image/webp': ['webp'], 'image/avif': ['heif'] };
    ensure(expected[input.mimeType].includes(metadata.format) && metadata.width <= 4096 && metadata.height <= 4096 && (!metadata.pages || metadata.pages === 1), 422, 'VALIDATION_ERROR', 'La imagen no cumple el formato o tamaño permitido.');
    output = await sharp(data).rotate().webp().toBuffer();
  } catch { ensure(false, 422, 'VALIDATION_ERROR', 'No se pudo procesar la imagen.'); }
  const _id = new ObjectId();
  await ctx.db.collection('images').insertOne({ _id, data: output, mimeType: 'image/webp', width: metadata.width, height: metadata.height, createdAt: new Date() });
  return { id: _id, url: `/media/${_id.toHexString()}` };
}
