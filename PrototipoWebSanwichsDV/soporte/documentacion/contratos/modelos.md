# Modelos y validaciones compartidas

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

Los nombres de campo conservan la implementación. Un modelo común evita repetir la misma definición en cada ficha; sus campos forman parte del contrato de las operaciones que lo referencian. Los objetos estrictos rechazan propiedades extra. Un campo opcional de texto se omite cuando no tiene valor, en vez de enviar una cadena vacía.

## EmptyBody

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| body | object | Sí | Objeto vacío {}. No admite propiedades adicionales. | según la operación |

## Credentials

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| email | string | Sí | Correo válido de hasta 254 caracteres; normalizado a minúsculas. | personal |
| password | string | Sí | 8–128 caracteres. No se registra ni devuelve. | credencial de usuario |

## Registration

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| run | string | Sí | RUN con verificador válido. Acepta texto con o sin puntos/guion y normaliza el valor. | personal restringido |
| name | string | Sí | 3–100 caracteres, sin etiquetas HTML. | personal |
| birthDate | string YYYY-MM-DD | Sí | Fecha válida y no futura, según America/Santiago. | personal |
| sex | string enum | Sí | female, male o not_specified. | personal |
| email | string | Sí | Correo válido, hasta 254 caracteres; debe ser único. | personal |
| password | string | Sí | 8–128 caracteres; se almacena como hash Argon2id. | credencial de usuario |
| phone | string | Sí | 9 dígitos nacionales empezando en 2–9; +56 opcional; se guarda +56 seguido de 9 dígitos. | personal |
| address | Address | Sí | Dirección completa; ver modelo Address. | personal restringido |

## Address

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| street | string | Sí | 5–160 caracteres. | personal restringido |
| apartment | string | No | 1–60 caracteres si se envía. | personal restringido |
| commune | string | Sí | 2–80 caracteres. | personal restringido |
| province | string | Sí | 2–80 caracteres. | personal restringido |
| region | string | Sí | 2–80 caracteres. | personal restringido |
| notes | string | No | 1–200 caracteres si se envía. | personal restringido |
| coordinates | object | No | latitude [-90,90], longitude [-180,180], confirmed=true; source manual/device/geoapify; accuracyMeters opcional 0–100000. Su aceptación depende del proveedor de direcciones seleccionado. | ubicación restringida |
| validationId | string | No | 64 caracteres hexadecimales, emitidos por A10 y vinculados a la cuenta y dirección. | referencia confidencial |
| validationConfirmed | boolean literal true | No | Confirmación del resultado elegido cuando se utiliza validationId. | restringido |
| validationLabel | string | No | 1–600 caracteres; el servidor obtiene el resultado oficial al verificar la referencia. | personal restringido |

## Profile

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| name | string | Sí | 3–100 caracteres, sin etiquetas HTML. | personal |
| address | Address | No | Obligatoria para client; prohibida para personal interno. No permite cambiar correo, rol ni estado. | personal restringido |

## EmailOnly

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| email | string | Sí | Correo válido, hasta 254 caracteres; normalizado a minúsculas. | personal |

## Quote

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| items | array | Sí | 1–100 líneas; productId de 24 hex, quantity entero 1–99, promotionId de 24 hex opcional; no repetir productId. | selección restringida |
| deliveryMethod | string enum | Sí | delivery o pickup. | restringido |
| branchId | string ObjectId | No | Obligatoria en pickup; en delivery, opcional para elegir un local habilitado. | público |
| addressSource | string enum | No | account o custom; obligatoria para delivery y prohibida en pickup. | restringido |
| deliveryAddress | Address | No | Obligatoria solo en delivery con addressSource=custom; prohibida en los demás casos. | personal restringido |

## QuoteReference

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| quoteId | string ObjectId | Sí | Cotización propia, vigente y compatible con las condiciones recalculadas. | restringido |

## PaymentStart

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| orderId | string ObjectId | Sí | Pedido propio en pending_payment y dentro de su plazo de pago. | restringido |
| paymentMethod | string enum | Sí | card o webpay. La interfaz actual utiliza webpay. | restringido |

## PaymentConfirmation

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| providerEventId | string | Sí | 1–200 caracteres; único por proveedor y asociado al pago. | referencia técnica restringida |
| providerToken | string | Sí | 1–2048 caracteres; se comprueba contra el proveedor, no contra la opinión del navegador. | token confidencial del proveedor |

## Product

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| name | string | Sí | 3–60 caracteres; no se exige nombre único. | público al publicar |
| description | string | Sí | 5–280 caracteres. | público al publicar |
| price | integer | Sí | CLP: 100–1000000. | público al publicar |
| category | string enum | Sí | sandwiches, wraps o drinks. | público al publicar |
| tags | array de strings | Sí | Máximo 8 etiquetas únicas; cada una de 1–24 caracteres. | público al publicar |
| visible | boolean | Sí | Control de publicación. | administrativo |
| available | boolean | Sí | Disponibilidad de compra. | público al publicar |
| image | object | Sí | Nueva: mimeType permitido y dataBase64; reutilizada: id de la imagen del mismo producto. S10 exige nueva. Ver notas de imágenes. | imagen pública y entrada administrativa |

## Team

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| name | string | Sí | 3–100 caracteres. | personal |
| email | string | Sí | Correo válido hasta 254 caracteres; único. | personal |
| role | string enum | Sí | administrator, cashier, dispatch u owner. No admite client. | administrativo |
| active | boolean | Sí | Habilitar no reemplaza la verificación del correo ni la creación de contraseña. | administrativo |

## ManagedClient

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| run | string | Sí | RUN válido con dígito verificador; único. | personal restringido |
| name | string | Sí | 3–100 caracteres. | personal |
| birthDate | string YYYY-MM-DD | Sí | Fecha válida no futura. | personal |
| sex | string enum | Sí | female, male o not_specified. | personal |
| email | string | Sí | Correo válido hasta 254 caracteres, único. | personal |
| phone | string | Sí | 9 dígitos chilenos, prefijo +56 opcional. | personal |
| address | Address | Sí | Dirección completa. | personal restringido |
| active | boolean | No | Predeterminado true. El formulario envía explícitamente el estado. No se admite password ni role. | administrativo |

## Cancellation

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| reason | string | Sí | 5–300 caracteres; se conserva para trazabilidad. | motivo restringido |

## VerificationCode

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| code | string | Sí | Exactamente seis dígitos; solo el código vigente y enviado puede confirmar. | credencial temporal |

## AddressSearch

| Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|
| address | object | Sí | Solo street (5–160), commune/province/region (2–80); no enviar coordenadas, departamento ni propiedades extra a este buscador. | personal restringido |

## Modelos de salida y cambios de estado

Las fichas presentan la respuesta completa del escenario de ejemplo. `data` puede ser objeto, array o null; una lista vacía no es un error. Las fechas viajan como ISO 8601 y los ID BSON como cadenas hexadecimales. Los importes son enteros CLP. Los totales y estados oficiales proceden del servidor.

- Producto público: id, name, description, price, category, tags, available, image.url. Producto administrativo añade visible, displayOrder, image.id y fechas.
- Cuenta de equipo: id, name, email, role, active, activationStatus, emailVerified.
- Perfil de sesión cliente: id, name, email, role, emailVerified, address y phone. El personal no recibe dirección de cliente.
- Línea de pedido: productId, name, quantity, unitPrice, discount, lineTotal. La referencia de promoción se conserva internamente; `linesDTO` no la publica como campo de salida.
- Totales: subtotal, discount, deliveryFee, total, currency.
- Pedido: id, number, status, items, delivery, totals, receivedAt. Delivery depende de pickup/delivery y la autorización de la operación.
- Pago: id, orderId, status, amount, currency, provider; C06 lo reduce a status/provider.
- Tarjeta: id, brand, last4, environment, removalPending. No PAN ni CVV.

## Variantes de éxito que deben interpretarse

- S03: el ejemplo es anónimo; autenticado devuelve `authenticated=true` y el perfil autorizado.
- S07: 201 creación; 200 reproducción idempotente.
- S08: 201 preparado, 200 reutilizado y 202 pendiente. `action` puede ser null.
- S13: `payment.status` puede ser pending/declined/approved; `sale` puede ser null y `preparationAllowed=false`. Un pedido anulado o entregado no vuelve a cocina.
- S14: 202 trabajo pendiente; 200 con `{receipt:{id,number,saleId,issuedAt,documentUrl},emailDelivery:{status}}` cuando existe documento.
- A03: `starting` y `processing` pueden devolver action=null; el usuario no debe interpretarlo como tarjeta guardada.
- A09: state puede indicar pending, expired, locked o verified; deliveryStatus puede reflejar queued, sent, retry o waiting_configuration.
- C06: `data=null` cuando el pedido autorizado todavía no tiene pago.
- C09: `cancellation=null` si no existe anulación.
- C03: receipt puede ser null; las filas y totales corresponden a la caja del cajero autenticado.
