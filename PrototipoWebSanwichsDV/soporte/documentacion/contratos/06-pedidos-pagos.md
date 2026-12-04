# Pedidos, pagos y anulación administrativa

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

[Índice general y convenciones](README.md) · [Modelos y validaciones compartidas](modelos.md)

| ID | Operación | Método y ruta | Acceso |
|---|---|---|---|
| S06 | [Cotizar pedido](#s06) | POST /api/v1/order-quotes | client. Ver alcance y reglas de esta ficha. |
| S07 | [Registrar pedido desde cotización](#s07) | POST /api/v1/orders | client. Ver alcance y reglas de esta ficha. |
| S08 | [Iniciar o retomar pago de pedido](#s08) | POST /api/v1/payments | client. Ver alcance y reglas de esta ficha. |
| S13 | [Confirmar resultado de pago](#s13) | POST /api/v1/payments/:paymentId/confirmation | Solo red privada: identidad payments, propósito payment. |
| S18 | [Anular pedido propio o desde administración](#s18) | PUT /api/v1/orders/:orderId/cancellation | administrator, client. Ver alcance y reglas de esta ficha. |
| C02 | [Consultar pedido propio](#c02) | GET /api/v1/me/orders/:orderId | client. Solo propietario. |
| C11 | [Consultar pedidos recientes propios](#c11) | GET /api/v1/me/orders | client. Ver alcance y reglas de esta ficha. |
| C04 | [Consultar representación de pedido para pantalla](#c04) | GET /api/v1/screen/orders/:orderId | client, administrator, dispatch. Ver alcance y reglas de esta ficha. |
| C06 | [Consultar estado de pago para pantalla](#c06) | GET /api/v1/screen/orders/:orderId/payment | client, administrator, dispatch. Ver alcance y reglas de esta ficha. |
| C09 | [Consultar motivo de anulación](#c09) | GET /api/v1/orders/:orderId/cancellation | administrator, owner. Ver alcance y reglas de esta ficha. |

<a id="s06"></a>

## S06 · Cotizar pedido

| Aspecto | Contrato |
|---|---|
| Requisito | RF1, RF2, RF4, Regla de cobertura |
| Pantalla y acción | P02 · checkout.html: Consultar total. |
| Propósito | Cotizar pedido |
| Verbo y ruta | POST /api/v1/order-quotes |
| Sistema custodio | orders |
| Acceso y alcance | client. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/cliente/s06-cotizar-pedido.js](../../../backend/services/cliente/s06-cotizar-pedido.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | items | array | Sí | 1–100 líneas; productId de 24 hex, quantity entero 1–99, promotionId de 24 hex opcional; no repetir productId. | selección restringida |
| body | deliveryMethod | string enum | Sí | delivery o pickup. | restringido |
| body | branchId | string ObjectId | No | Obligatoria en pickup; en delivery, opcional para elegir un local habilitado. | público |
| body | addressSource | string enum | No | account o custom; obligatoria para delivery y prohibida en pickup. | restringido |
| body | deliveryAddress | Address | No | Obligatoria solo en delivery con addressSource=custom; prohibida en los demás casos. | personal restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.quoteId | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.items | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.delivery | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.currency | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.subtotal | number | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.discount | number | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.total | number | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.expiresAt | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo client activo y verificado.
- Servidor calcula precios, promociones, cantidades, descuentos, stock, local, cobertura y total; no acepta totales del navegador.
- Cotización válida diez minutos. Delivery gratuito dentro del radio del local; fuera de cobertura se rechaza.
- No repite productId; no mezcla línea normal y promocional del mismo producto en una cotización.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 409 | PRODUCT_UNAVAILABLE | Producto no comprable. |
| 409 | OUT_OF_STOCK | Stock insuficiente. |
| 409 | PROMOTION_NOT_APPLICABLE | Promoción no vigente. |
| 422 | OUTSIDE_DELIVERY_AREA | Dirección fuera del radio. |
| 422 | ADDRESS_VALIDATION_REQUIRED | Validación de dirección pendiente o vencida. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/order-quotes",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "items": [
      {
        "productId": "000000000000000000000001",
        "quantity": 1
      }
    ],
    "deliveryMethod": "pickup",
    "branchId": "000000000000000000000002"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "quoteId": "000000000000000000000005",
    "items": [
      {
        "productId": "000000000000000000000001",
        "name": "Sándwich de prueba",
        "quantity": 1,
        "unitPrice": 6500,
        "discount": 0,
        "lineTotal": 6500
      }
    ],
    "delivery": {
      "method": "pickup",
      "branchId": "000000000000000000000002",
      "branchName": "Local de Prueba",
      "fee": 0
    },
    "currency": "CLP",
    "subtotal": 6500,
    "discount": 0,
    "total": 6500,
    "expiresAt": "2026-11-08T15:10:00.000Z"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [coordinates.test.js](../../../soporte/pruebas/coordinates.test.js)
- [geocoding.test.js](../../../soporte/pruebas/geocoding.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s07"></a>

## S07 · Registrar pedido desde cotización

| Aspecto | Contrato |
|---|---|
| Requisito | RF1, RF2, RF4 |
| Pantalla y acción | P02 · checkout.html: Confirmar pedido. |
| Propósito | Registrar pedido desde cotización |
| Verbo y ruta | POST /api/v1/orders |
| Sistema custodio | orders |
| Acceso y alcance | client. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 201, 200 · JSON |
| Código fuente | [backend/services/cliente/s07-registrar-pedido.js](../../../backend/services/cliente/s07-registrar-pedido.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | quoteId | string ObjectId | Sí | Cotización propia, vigente y compatible con las condiciones recalculadas. | restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |
| header | Idempotency-Key | UUID v4 | Sí | Nueva clave por intención; misma clave y contenido para reintentar. | referencia restringida |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.order | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Idempotency-Key UUID v4 obligatorio: el mismo intento conserva la misma clave.
- Comprueba propietario y vigencia; recalcula condiciones y reserva stock en una transacción.
- Crea pending_payment, con plazo de pago de quince minutos. No habilita preparación.
- La cola por producto reduce conflictos; MongoDB sigue siendo autoridad. Reintento idéntico no crea otro pedido.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Cotización inexistente o ajena. |
| 409 | QUOTE_EXPIRED | Cotización vencida. |
| 409 | QUOTE_CHANGED | Cambió precio, promoción o entrega. |
| 409 | IDEMPOTENCY_CONFLICT | Clave usada con otro contenido. |
| 409 | TRANSACTION_BUSY | Contención tras reintentos. |
| 429 | CHECKOUT_BUSY | Cola temporal de pedidos llena. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/orders",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>",
    "Idempotency-Key": "71c5ad6d-8b50-4b1e-9da8-c103efef2626"
  },
  "body": {
    "quoteId": "000000000000000000000005"
  }
}
```

### Ejemplo de respuesta

HTTP **201**.

```json
{
  "data": {
    "order": {
      "id": "000000000000000000000006",
      "number": "PED-000000000000000000000006",
      "status": "pending_payment",
      "items": [
        {
          "productId": "000000000000000000000001",
          "name": "Sándwich de prueba",
          "quantity": 1,
          "unitPrice": 6500,
          "discount": 0,
          "lineTotal": 6500
        }
      ],
      "delivery": {
        "method": "pickup",
        "branchId": "000000000000000000000002",
        "branchName": "Local de Prueba",
        "fee": 0
      },
      "totals": {
        "subtotal": 6500,
        "discount": 0,
        "deliveryFee": 0,
        "total": 6500,
        "currency": "CLP"
      },
      "receivedAt": "2026-11-08T15:00:00.000Z"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)
- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s08"></a>

## S08 · Iniciar o retomar pago de pedido

| Aspecto | Contrato |
|---|---|
| Requisito | RF2, RF4 |
| Pantalla y acción | P02 · checkout.html: Continuar a Webpay. |
| Propósito | Iniciar o retomar pago de pedido |
| Verbo y ruta | POST /api/v1/payments |
| Sistema custodio | payments |
| Acceso y alcance | client. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 201, 200, 202 · JSON |
| Código fuente | [backend/services/cliente/s08-iniciar-pago.js](../../../backend/services/cliente/s08-iniciar-pago.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | orderId | string ObjectId | Sí | Pedido propio en pending_payment y dentro de su plazo de pago. | restringido |
| body | paymentMethod | string enum | Sí | card o webpay. La interfaz actual utiliza webpay. | restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |
| header | Idempotency-Key | UUID v4 | Sí | Nueva clave por intención; misma clave y contenido para reintentar. | referencia restringida |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.payment | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.action | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Idempotency-Key UUID v4 obligatorio. Solo pedido propio pendiente y dentro del plazo.
- Reutiliza o comprueba el intento activo; no abre otro cobro ante una confirmación incierta.
- 201: intento preparado; 200: existente/reproducido; 202: preparación o comprobación pendiente, action puede ser null.
- El inicio fallido se recupera con reserva persistente y espera creciente, conservando pedido y pago. Webpay solo repite la creación antes de entregar el token; un adaptador propio necesita garantía explícita de idempotencia.
- Guarda cifrada la respuesta recibida para aplicar cambios locales sin otra llamada externa. El trabajador también recupera inicios pendientes y cierra los que ya no tienen un pedido vigente.
- Sin garantía de repetición, con registros antiguos sin política o tras cambiar de proveedor, exige comprobación en lugar de abrir otro pago.
- La llamada externa se realiza fuera de la transacción; el navegador nunca fija approved ni amount.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Pedido ajeno o no disponible. |
| 409 | ORDER_STATE_CONFLICT | Pedido pagado, anulado o vencido. |
| 409 | PAYMENT_ATTEMPT_CLOSED | Intento anterior cerrado. |
| 409 | PAYMENT_CHECK_PENDING | Comprobación concurrente en curso. |
| 503 | PAYMENT_VERIFICATION_PENDING | Resultado aún incierto. |
| 503 | PAYMENT_START_UNCERTAIN | El inicio requiere comprobación antes de repetirse. |
| 503 | INTEGRATION_NOT_CONFIGURED | Proveedor sin configurar. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/payments",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>",
    "Idempotency-Key": "71c5ad6d-8b50-4b1e-9da8-c103efef2626"
  },
  "body": {
    "orderId": "000000000000000000000006",
    "paymentMethod": "webpay"
  }
}
```

### Ejemplo de respuesta

HTTP **201**.

```json
{
  "data": {
    "payment": {
      "id": "000000000000000000000007",
      "orderId": "000000000000000000000006",
      "status": "pending",
      "amount": 6500,
      "currency": "CLP",
      "provider": "webpay_integration"
    },
    "action": {
      "type": "redirect",
      "url": "http://127.0.0.1:3000/integrations/webpay/000000000000000000000007"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [payment-start.test.js](../../../soporte/pruebas/payment-start.test.js)
- [payment-retries.test.js](../../../soporte/pruebas/payment-retries.test.js)
- [services.test.js](../../../soporte/pruebas/services.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)
- [checkout-ui.test.js](../../../soporte/pruebas/checkout-ui.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s13"></a>

## S13 · Confirmar resultado de pago

| Aspecto | Contrato |
|---|---|
| Requisito | RF2, RF4, RF8 |
| Pantalla y acción | T02 · retorno/reconciliación de payments; sin botón público de aprobación. |
| Propósito | Confirmar resultado de pago |
| Verbo y ruta | POST /api/v1/payments/:paymentId/confirmation |
| Sistema custodio | payments |
| Acceso y alcance | Solo red privada: identidad payments, propósito payment. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 201, 200 · JSON |
| Código fuente | [backend/services/interno/s13-confirmar-pago.js](../../../backend/services/interno/s13-confirmar-pago.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | paymentId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| body | providerEventId | string | Sí | 1–200 caracteres; único por proveedor y asociado al pago. | referencia técnica restringida |
| body | providerToken | string | Sí | 1–2048 caracteres; se comprueba contra el proveedor, no contra la opinión del navegador. | token confidencial del proveedor |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Authorization | Bearer | Sí | Credencial privada de propósito payment, además de mTLS/JWT técnico; no una cookie de cliente. | secreto de integración |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.payment | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.sale | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.preparationAllowed | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo red privada, identidad payments y propósito payment. El edge la bloquea.
- Consulta al proveedor y comprueba referencia, monto y moneda.
- Aprobación crea venta única asociada a caja activa con cajero habilitado/verificado, y emite evento duradero.
- Duplicados devuelven el resultado sin repetir venta. Pendiente/rechazado no habilita cocina.
- Pedido anulado o entregado no vuelve a preparación; no se simula un reembolso.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 409 | PAYMENT_MISMATCH | Referencia o importe no coincide. |
| 409 | PAYMENT_EVENT_CONFLICT | Evento de otro pago. |
| 409 | PAYMENT_STATE_CONFLICT | Cambio de estado incompatible. |
| 503 | CASH_REGISTER_NOT_CONFIGURED | No hay caja operativa. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/payments/000000000000000000000007/confirmation",
  "headers": {
    "Accept": "application/json",
    "Content-Type": "application/json",
    "Authorization": "Bearer <referencia-payment-configurada-en-servidor>",
    "X-Sandwich-Caller": "payments",
    "X-Sandwich-Service-Authorization": "Bearer <jwt-tecnico-ficticio-de-alcance-limitado>"
  },
  "body": {
    "providerEventId": "evento-ficticio-001",
    "providerToken": "<token-ficticio-del-proveedor>"
  }
}
```

### Ejemplo de respuesta

HTTP **201**.

```json
{
  "data": {
    "payment": {
      "id": "000000000000000000000007",
      "status": "approved"
    },
    "sale": {
      "id": "000000000000000000000008",
      "number": "VEN-000000000000000000000008",
      "orderId": "000000000000000000000006",
      "total": 6500,
      "currency": "CLP",
      "cashRegisterId": "00000000000000000000000c",
      "cashierId": "000000000000000000000003"
    },
    "preparationAllowed": true
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [cashier.test.js](../../../soporte/pruebas/cashier.test.js)
- [payment-retries.test.js](../../../soporte/pruebas/payment-retries.test.js)
- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s18"></a>

## S18 · Anular pedido propio o desde administración

| Aspecto | Contrato |
|---|---|
| Requisito | RF3, RF10 |
| Pantalla y acción | P02 · perfil del cliente: anular pedido propio; P03 · admin.html: anular pedido y registrar motivo. |
| Propósito | Anular pedido propio o desde administración |
| Verbo y ruta | PUT /api/v1/orders/:orderId/cancellation |
| Sistema custodio | orders |
| Acceso y alcance | administrator, client. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/administracion/s18-anular-compra.js](../../../backend/services/administracion/s18-anular-compra.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | orderId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| body | reason | string | Sí | 5–300 caracteres; se conserva para trazabilidad. | motivo restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.orderId | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.status | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.cancellation | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.refundProcessed | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Administrator puede anular pedidos operativos; client solo puede anular su propio pedido permitido por el estado.
- En un pedido pagado la interfaz identifica la solicitud de reembolso como simulación de prueba: no se transfiere dinero ni se implementará un reembolso real.
- Conserva pedido, venta y comprobante; libera reservas y comunica la anulación a los consumidores.
- Repetir con el mismo motivo es idempotente; otro motivo posterior se rechaza. No anula una entrega ya cerrada.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Pedido inexistente o ajeno. |
| 409 | CANCELLATION_CONFLICT | Ya anulado con otro motivo. |
| 409 | ORDER_STATE_CONFLICT | Estado no anulable. |
| 409 | ORDER_ALREADY_DELIVERED | Entrega completada. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "PUT",
  "url": "/api/v1/orders/000000000000000000000006/cancellation",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "reason": "Solicitud de anulación de prueba."
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "orderId": "000000000000000000000006",
    "status": "cancelled",
    "cancellation": {
      "reason": "Solicitud de anulación de prueba.",
      "cancelledAt": "2026-11-08T15:00:00.000Z",
      "refundRequested": true,
      "refundProcessed": false
    },
    "refundProcessed": false
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)
- [reporting.test.js](../../../soporte/pruebas/reporting.test.js)
- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c02"></a>

## C02 · Consultar pedido propio

| Aspecto | Contrato |
|---|---|
| Requisito | RF1, RF4, M8 agregación |
| Pantalla y acción | P02 · seguimiento/recuperación del pedido propio. |
| Propósito | Consultar pedido propio |
| Verbo y ruta | GET /api/v1/me/orders/:orderId |
| Sistema custodio | orders |
| Acceso y alcance | client. Solo propietario. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/systems/context-routes.js](../../../backend/systems/context-routes.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | orderId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.id | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.number | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.status | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.items | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.delivery | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.totals | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.receivedAt | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo client propietario. Un recurso ajeno se presenta como no disponible.
- Devuelve snapshot, totales y entrega del pedido; puede incluir domicilio propio restringido.
- No permite elegir clientId ni modificar importes o estados.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Pedido inexistente o ajeno. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/me/orders/000000000000000000000006",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "id": "000000000000000000000006",
    "number": "PED-000000000000000000000006",
    "status": "pending_payment",
    "items": [
      {
        "productId": "000000000000000000000001",
        "name": "Sándwich de prueba",
        "quantity": 1,
        "unitPrice": 6500,
        "discount": 0,
        "lineTotal": 6500
      }
    ],
    "delivery": {
      "method": "pickup",
      "branchId": "000000000000000000000002",
      "branchName": "Local de Prueba",
      "fee": 0
    },
    "totals": {
      "subtotal": 6500,
      "discount": 0,
      "deliveryFee": 0,
      "total": 6500,
      "currency": "CLP"
    },
    "receivedAt": "2026-11-08T15:00:00.000Z"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c11"></a>

## C11 · Consultar pedidos recientes propios

| Aspecto | Contrato |
|---|---|
| Requisito | RF3, RF4 |
| Pantalla y acción | P02 · perfil del cliente: pedidos recientes, código y acceso al detalle. |
| Propósito | Consultar pedidos recientes propios |
| Verbo y ruta | GET /api/v1/me/orders |
| Sistema custodio | orders |
| Acceso y alcance | client. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/systems/context-routes.js](../../../backend/systems/context-routes.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo client autenticado; devuelve hasta los 10 pedidos propios más recientes.
- La propiedad se determina con la identidad de sesión, no con un clientId enviado.
- La solicitud de anulación del pedido se realiza mediante S18; los pedidos no se modifican desde esta consulta.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/me/orders",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": [
    {
      "id": "000000000000000000000006",
      "number": "PED-000000000000000000000006",
      "status": "pending_payment",
      "items": [
        {
          "productId": "000000000000000000000001",
          "name": "Sándwich de prueba",
          "quantity": 1,
          "unitPrice": 6500,
          "discount": 0,
          "lineTotal": 6500
        }
      ],
      "delivery": {
        "method": "pickup",
        "branchId": "000000000000000000000002",
        "branchName": "Local de Prueba",
        "fee": 0
      },
      "totals": {
        "subtotal": 6500,
        "discount": 0,
        "deliveryFee": 0,
        "total": 6500,
        "currency": "CLP"
      },
      "receivedAt": "2026-11-08T15:00:00.000Z"
    }
  ],
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)
- [services.test.js](../../../soporte/pruebas/services.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c04"></a>

## C04 · Consultar representación de pedido para pantalla

| Aspecto | Contrato |
|---|---|
| Requisito | RF1, RF13, M8 agregación |
| Pantalla y acción | P02/P03 · consumidor GraphQL orderSummary y kitchenQueue. |
| Propósito | Consultar representación de pedido para pantalla |
| Verbo y ruta | GET /api/v1/screen/orders/:orderId |
| Sistema custodio | orders |
| Acceso y alcance | client, administrator, dispatch. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/systems/context-routes.js](../../../backend/systems/context-routes.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | orderId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.id | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.number | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.status | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.items | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.delivery | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.totals | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.receivedAt | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Cliente solo sobre pedido propio; administrator puede consultar; dispatch solo sobre pedidos payment_confirmed.
- Resume dirección para pantalla; no devuelve el objeto completo de dirección en delivery.
- No expone contacto, contraseña ni token del proveedor. Los importes siguen siendo los oficiales del pedido.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Pedido inexistente o fuera del alcance del rol. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/screen/orders/000000000000000000000006",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "id": "000000000000000000000006",
    "number": "PED-000000000000000000000006",
    "status": "pending_payment",
    "items": [
      {
        "productId": "000000000000000000000001",
        "name": "Sándwich de prueba",
        "quantity": 1,
        "unitPrice": 6500,
        "discount": 0,
        "lineTotal": 6500
      }
    ],
    "delivery": {
      "method": "pickup",
      "branchId": "000000000000000000000002",
      "branchName": "Local de Prueba",
      "fee": 0,
      "addressSummary": "Local de Prueba"
    },
    "totals": {
      "subtotal": 6500,
      "discount": 0,
      "deliveryFee": 0,
      "total": 6500,
      "currency": "CLP"
    },
    "receivedAt": "2026-11-08T15:00:00.000Z"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [aggregation.test.js](../../../soporte/pruebas/aggregation.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c06"></a>

## C06 · Consultar estado de pago para pantalla

| Aspecto | Contrato |
|---|---|
| Requisito | RF2, RF4, M8 agregación |
| Pantalla y acción | P02/P03 · GraphQL: estado resumido del pago. |
| Propósito | Consultar estado de pago para pantalla |
| Verbo y ruta | GET /api/v1/screen/orders/:orderId/payment |
| Sistema custodio | payments |
| Acceso y alcance | client, administrator, dispatch. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/systems/context-routes.js](../../../backend/systems/context-routes.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | orderId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.status | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.provider | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Mismo alcance de pedido que C04.
- Selecciona el último intento por createdAt/_id; devuelve null si no existe pago.
- Solo status/provider, sin tokens, referencia bancaria ni datos de tarjeta.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Pedido inexistente o fuera del alcance del rol. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/screen/orders/000000000000000000000006/payment",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "status": "pending",
    "provider": "webpay_integration"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [aggregation.test.js](../../../soporte/pruebas/aggregation.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c09"></a>

## C09 · Consultar motivo de anulación

| Aspecto | Contrato |
|---|---|
| Requisito | RF3, RF9 |
| Pantalla y acción | P03 · admin.html: Ver motivo de compra anulada. |
| Propósito | Consultar motivo de anulación |
| Verbo y ruta | GET /api/v1/orders/:orderId/cancellation |
| Sistema custodio | orders |
| Acceso y alcance | administrator, owner. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/systems/context-routes.js](../../../backend/systems/context-routes.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | orderId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.orderId | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.status | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.cancellation | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator u owner.
- cancellation es null si el pedido no está anulado.
- Permite consultar trazabilidad, no cambiar motivo ni procesar devolución.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Pedido no disponible. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/orders/000000000000000000000006/cancellation",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "orderId": "000000000000000000000006",
    "status": "cancelled",
    "cancellation": {
      "reason": "Solicitud recibida por administración.",
      "cancelledAt": "2026-11-08T15:00:00.000Z"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [systems.test.js](../../../soporte/pruebas/systems.test.js)
- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.
