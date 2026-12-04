# Despacho, cocina y cierre de entrega

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

[Índice general y convenciones](README.md) · [Modelos y validaciones compartidas](modelos.md)

| ID | Operación | Método y ruta | Acceso |
|---|---|---|---|
| S19 | [Consultar cola de despacho](#s19) | GET /api/v1/dispatch-orders | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| S20 | [Obtener comanda de despacho](#s20) | GET /api/v1/orders/:orderId/dispatch-note | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| C08 | [Recibir eventos de cocina en vivo](#c08) | GET /api/v1/kitchen-events | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| C10 | [Confirmar entrega o retiro](#c10) | PUT /api/v1/orders/:orderId/delivery-completion | administrator, dispatch. Ver alcance y reglas de esta ficha. |

<a id="s19"></a>

## S19 · Consultar cola de despacho

| Aspecto | Contrato |
|---|---|
| Requisito | RF2, RF13 |
| Pantalla y acción | P03 · admin.html#despacho: listar pedidos pagados. |
| Propósito | Consultar cola de despacho |
| Verbo y ruta | GET /api/v1/dispatch-orders |
| Sistema custodio | dispatch |
| Acceso y alcance | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/despacho/s19-consultar-cola-despacho.js](../../../backend/services/despacho/s19-consultar-cola-despacho.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| query | page | integer como string | No | 1–1000000; predeterminado 1. | público |
| query | limit | integer como string | No | 1–100; predeterminado 20. | público |
| query | date | string YYYY-MM-DD | Sí | Día en America/Santiago. | público |
| query | deliveryMethod | string enum | No | delivery o pickup. | público |
| query | branchId | string ObjectId | No | Sucursal a filtrar. | público |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator o dispatch. Orden de receivedAt y _id ascendente.
- Incluye payment_confirmed sin delivery.deliveredAt; excluye pendientes, anulados y entregados.
- Devuelve nombre y destino mínimo; no devuelve precios ni contacto completo.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/dispatch-orders?date=2026-11-08&page=1&limit=20",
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
      "orderId": "000000000000000000000006",
      "number": "PED-000000000000000000000006",
      "receivedAt": "2026-11-08T15:00:00.000Z",
      "deliveryMethod": "delivery",
      "customer": {
        "name": "Cliente de Prueba"
      },
      "destinationSummary": "Calle de Prueba 123, Departamento 501, Recoleta",
      "paymentStatus": "approved"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)
- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s20"></a>

## S20 · Obtener comanda de despacho

| Aspecto | Contrato |
|---|---|
| Requisito | RF2, RF13 |
| Pantalla y acción | P03 · admin.html#despacho: Obtener orden / Imprimir. |
| Propósito | Obtener comanda de despacho |
| Verbo y ruta | GET /api/v1/orders/:orderId/dispatch-note |
| Sistema custodio | dispatch |
| Acceso y alcance | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/despacho/s20-obtener-orden-despacho.js](../../../backend/services/despacho/s20-obtener-orden-despacho.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | orderId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.orderId | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.number | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.receivedAt | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.customer | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.delivery | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.items | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.paymentStatus | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator o dispatch, sobre pedido pagado no anulado ni entregado.
- Incluye departamento; teléfono solo en delivery. Excluye notas libres y precios.
- Devuelve JSON; la interfaz prepara la hoja y ejecuta la impresión. No afirma emitir un PDF desde este endpoint.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Pedido inexistente. |
| 409 | ORDER_STATE_CONFLICT | No está pagado o está anulado. |
| 409 | ORDER_ALREADY_DELIVERED | Ya fue entregado. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/orders/000000000000000000000006/dispatch-note",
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
    "number": "PED-000000000000000000000006",
    "receivedAt": "2026-11-08T15:00:00.000Z",
    "customer": {
      "name": "Cliente de Prueba",
      "phone": "+56912345678"
    },
    "delivery": {
      "method": "delivery",
      "branchId": "000000000000000000000002",
      "destinationSummary": "Calle de Prueba 123, Departamento 501, Recoleta"
    },
    "items": [
      {
        "productId": "000000000000000000000001",
        "name": "Sándwich de prueba",
        "quantity": 1
      }
    ],
    "paymentStatus": "approved"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [privacy.test.js](../../../soporte/pruebas/privacy.test.js)
- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c08"></a>

## C08 · Recibir eventos de cocina en vivo

| Aspecto | Contrato |
|---|---|
| Requisito | RF13, M9 streaming |
| Pantalla y acción | P03 · admin.html: actualizaciones de cocina mediante EventSource. |
| Propósito | Recibir eventos de cocina en vivo |
| Verbo y ruta | GET /api/v1/kitchen-events |
| Sistema custodio | graphql |
| Acceso y alcance | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · SSE |
| Código fuente | [backend/gateway/kitchen-stream.js](../../../backend/gateway/kitchen-stream.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| query | branchId | string ObjectId | No | Sucursal opcional. | público |
| header | Last-Event-Id | string | No | 1–16 dígitos decimales; cursor de reanudación, no UUID. | cursor operativo restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| event_id | string | Cursor del evento; no es UUID de correlación. |
| type | string | RESET/ORDER_PAID/ORDER_CANCELLED/ORDER_DELIVERED, según evento. |
| order_id, branch_id, number | strings | Referencias operativas; pueden omitirse en RESET. |

- Solo administrator o dispatch. Necesita el despliegue de sistemas privados, BFF y streaming gRPC.
- Adaptación gRPC privado → SSE compatible con navegador; la sesión se vuelve a comprobar durante la conexión.
- SSE incluye retry:2000, id numérico y eventos kitchen; una revocación emite access_revoked y cierra.
- El cursor permite reanudar; la interfaz refresca la cola autorizada y no interpreta el evento como datos completos del pedido.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 503 | PRIVATE_SYSTEMS_REQUIRED | Modo de servidor único sin sistemas privados. |
| 429 | STREAM_LIMIT | Límite de conexiones de cocina alcanzado. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/kitchen-events?branchId=000000000000000000000002",
  "headers": {
    "Accept": "text/event-stream",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Last-Event-Id": "6"
  }
}
```

### Ejemplo de respuesta

HTTP 200, `Content-Type: text/event-stream`. No utiliza la envoltura JSON ordinaria.

```text
retry: 2000

id: 7
event: kitchen
data: {"event_id":"7","type":"ORDER_PAID","order_id":"000000000000000000000006","branch_id":"000000000000000000000002","number":"PED-000000000000000000000006"}

```

### Cobertura asociada

- [systems.test.js](../../../soporte/pruebas/systems.test.js)
- [integration-security.test.js](../../../soporte/pruebas/integration-security.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c10"></a>

## C10 · Confirmar entrega o retiro

| Aspecto | Contrato |
|---|---|
| Requisito | RF13, M7 retención |
| Pantalla y acción | P03 · admin.html#despacho: Confirmar entrega / Confirmar retiro. |
| Propósito | Confirmar entrega o retiro |
| Verbo y ruta | PUT /api/v1/orders/:orderId/delivery-completion |
| Sistema custodio | orders |
| Acceso y alcance | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/domain/complete-delivery.js](../../../backend/domain/complete-delivery.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | orderId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| body | (objeto completo) | object | Sí | Objeto vacío {}. No admite propiedades adicionales. | según la operación |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.orderId | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.deliveredAt | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator o dispatch; pedido payment_confirmed y no anulado.
- La hora y responsable los fija el servidor; repetir devuelve la misma fecha sin duplicar auditoría.
- Retira el pedido de preparación y emite orders.delivered; no cambia los nombres de estados existentes.
- Activa el plazo de conservación del domicilio; no inventa entregas para pedidos históricos.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Pedido inexistente. |
| 409 | ORDER_STATE_CONFLICT | Pedido pendiente de pago o anulado. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "PUT",
  "url": "/api/v1/orders/000000000000000000000006/delivery-completion",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {}
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "orderId": "000000000000000000000006",
    "deliveredAt": "2026-11-08T15:00:00.000Z"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.
