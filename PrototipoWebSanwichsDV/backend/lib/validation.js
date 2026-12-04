import { z } from 'zod';
import { DateTime } from 'luxon';
import { ObjectId } from 'mongodb';
import { ApiError } from './errors.js';

// Define las reglas de los campos antes de usar los datos que llegan a la API.
export const text = (min, max) => z.string().trim().min(min).max(max).refine(v => !/[<>\u0000-\u0008]/.test(v), 'Usa texto sin etiquetas HTML.');
export const id = z.string().regex(/^[a-f\d]{24}$/i, 'Identificador inválido.');
export const email = z.email().max(254).transform(v => v.toLowerCase());
export const password = z.string().min(8).max(128);
export const orderQuantity = z.number().int().min(1).max(10000);
export const chileanPhone = z.string().trim().transform(value => value.replace(/[ ()-]/g, '')).transform(value => /^[2-9]\d{8}$/.test(value) ? `+56${value}` : value).pipe(z.string().regex(/^\+56[2-9]\d{8}$/, 'Ingresa un teléfono chileno de 9 dígitos, con prefijo +56 opcional.'));
export const roles = ['administrator', 'cashier', 'dispatch', 'owner'];
export const category = z.enum(['sandwiches', 'wraps', 'drinks']);
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => DateTime.fromISO(v, { zone: 'America/Santiago' }).isValid, 'Fecha inválida.');
export const deliveryCoordinates = z.strictObject({
  latitude:z.number().finite().min(-90).max(90),longitude:z.number().finite().min(-180).max(180),
  confirmed:z.literal(true),source:z.enum(['manual','device','geoapify']).default('manual'),accuracyMeters:z.number().finite().nonnegative().max(100000).optional()
});
export const address = z.strictObject({ street: text(5, 160), apartment: text(1, 60).optional(), commune: text(2, 80), province: text(2, 80), region: text(2, 80), notes: text(1, 200).optional(),coordinates:deliveryCoordinates.optional(),validationId:z.string().regex(/^[a-f\d]{64}$/).optional(),validationConfirmed:z.literal(true).optional(),validationLabel:text(1,600).optional() });
export const userEditable = z.strictObject({ name: text(3, 100), email, role: z.enum(roles), active: z.boolean() });
export const productEditable = z.strictObject({
  name: text(3, 60), description: text(5, 280), price: z.number().int().min(100).max(1000000), category,
  tags: z.array(text(1, 24)).max(8).refine(v => new Set(v).size === v.length),
  visible: z.boolean(), available: z.boolean(),
  image: z.union([z.strictObject({ id }), z.strictObject({ mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/avif']), dataBase64: z.string().min(4).max(6990510) })])
});
// Calcula el dígito verificador y lo compara con el RUN ingresado.
export function validRun(value) {
  if (!/^[0-9]{1,8}-[0-9K]$/.test(value)) return false;
  const [body, dv] = value.split('-');
  if (Number(body) === 0) return false;
  let sum = 0, factor = 2;
  for (const digit of [...body].reverse()) { sum += Number(digit) * factor; factor = factor === 7 ? 2 : factor + 1; }
  const check = 11 - sum % 11;
  return dv === (check === 11 ? '0' : check === 10 ? 'K' : String(check));
}
export const registration = z.strictObject({
  run: z.string().transform(v => v.replace(/[.\s-]/g, '').toUpperCase()).transform(v => `${v.slice(0, -1)}-${v.slice(-1)}`).refine(validRun, 'RUN o dígito verificador inválido.'),
  name: text(3, 100), birthDate: date.refine(v => v <= DateTime.now().setZone('America/Santiago').toISODate(), 'La fecha no puede ser futura.'),
  sex: z.enum(['female', 'male', 'not_specified']), email, password,
  phone: chileanPhone, address
});
// Comprueba que los datos de sucursal y dirección correspondan a retiro o delivery.
export const quoteInput = z.strictObject({
  items: z.array(z.strictObject({ productId: id, quantity: orderQuantity, promotionId: id.optional() })).min(1).max(100).refine(v => new Set(v.map(i => i.productId)).size === v.length, 'No repitas productos.'),
  deliveryMethod: z.enum(['delivery', 'pickup']), addressSource: z.enum(['account', 'custom']).optional(), deliveryAddress: address.optional(), branchId: id.optional()
}).superRefine((v, ctx) => {
  const invalid = v.deliveryMethod === 'pickup'
    ? !v.branchId || v.addressSource !== undefined || v.deliveryAddress !== undefined
    : !v.addressSource || (v.addressSource === 'custom' ? !v.deliveryAddress : v.deliveryAddress !== undefined);
  if (invalid) ctx.addIssue({ code: 'custom', message: 'La dirección y sucursal deben corresponder a la modalidad de entrega.' });
});
const queryInteger = (fallback, max) => z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().max(max)).prefault(String(fallback));
const queryBoolean = z.enum(['true', 'false']).transform(v => v === 'true');
export const paging = { page: queryInteger(1, 1000000), limit: queryInteger(20, 100) };
export const filters = {
  products: z.strictObject({ ...paging, scope: z.enum(['public', 'admin']).default('public'), available: queryBoolean.optional(), visible: queryBoolean.optional(), branchId: id.optional(), category: category.optional(), q: text(1, 100).optional(), tags: z.union([text(1, 24), z.array(text(1, 24)).max(20)]).transform(v => Array.isArray(v) ? v : [v]).refine(v => new Set(v).size === v.length).optional() }),
  users: z.strictObject({ ...paging, q: text(1, 100).optional(), role: z.enum(roles).optional(), active: queryBoolean.optional() }),
  dispatch: z.strictObject({ ...paging, date, deliveryMethod: z.enum(['delivery', 'pickup']).optional(),branchId:id.optional() }),
  reports: z.strictObject({ from: date, to: date, groupBy: z.enum(['day', 'hour']).default('day'), documentsPage: queryInteger(1, 1000000), documentsLimit: queryInteger(1000, 1000) })
};
// Revisa los datos con su esquema y señala los campos que tienen errores.
export function parse(schema, value, location = 'body') {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new ApiError(location === 'body' ? 422 : 400, 'VALIDATION_ERROR', 'Revisa los datos de la solicitud.', parsed.error.issues.map(issue => ({ field: [location, ...issue.path].join('.'), code: 'INVALID_FORMAT', message: issue.message })));
}
export function oid(value) { return new ObjectId(parse(id, value, 'path')); }
export function period(from, to = from) {
  const start = DateTime.fromISO(from, { zone: 'America/Santiago' });
  const last = DateTime.fromISO(to, { zone: 'America/Santiago' });
  if (last < start || last.diff(start, 'days').days > 365) throw new ApiError(400, 'VALIDATION_ERROR', 'El período debe abarcar entre 1 y 366 días.');
  return { $gte: start.startOf('day').toJSDate(), $lt: last.plus({ days: 1 }).startOf('day').toJSDate() };
}
export const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export async function paginated(collection, query, filter, project, sort = { _id: 1 }) {
  const [total, values] = await Promise.all([
    collection.countDocuments(filter),
    collection.find(filter).sort(sort).skip((query.page - 1) * query.limit).limit(query.limit).toArray()
  ]);
  return { data: values.map(project), meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } };
}
