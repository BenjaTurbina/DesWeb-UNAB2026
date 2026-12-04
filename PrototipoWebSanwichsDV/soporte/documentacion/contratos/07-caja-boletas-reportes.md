# Caja, comprobantes y reportes

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

[Índice general y convenciones](README.md) · [Modelos y validaciones compartidas](modelos.md)

| ID | Operación | Método y ruta | Acceso |
|---|---|---|---|
| S09 | [Consultar reporte de ventas](#s09) | GET /api/v1/sales-reports | administrator, owner. Ver alcance y reglas de esta ficha. |
| S14 | [Solicitar o consultar emisión del comprobante](#s14) | POST /api/v1/sales/:saleId/receipt | cashier sobre venta propia; alternativa privada billing con propósito receipt. |
| C03 | [Consultar panel de caja propio](#c03) | GET /api/v1/me/cash-register | cashier. Ver alcance y reglas de esta ficha. |

<a id="s09"></a>

## S09 · Consultar reporte de ventas

| Aspecto | Contrato |
|---|---|
| Requisito | RF9 |
| Pantalla y acción | P03 · admin.html: resumen, gráficos y comprobantes por período. |
| Propósito | Consultar reporte de ventas |
| Verbo y ruta | GET /api/v1/sales-reports |
| Sistema custodio | reporting |
| Acceso y alcance | administrator, owner. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/administracion/s09-consultar-reporte.js](../../../backend/services/administracion/s09-consultar-reporte.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| query | from | string YYYY-MM-DD | Sí | Inicio inclusivo en America/Santiago. | público |
| query | to | string YYYY-MM-DD | Sí | Fin inclusivo; período entre 1 y 366 días. | público |
| query | groupBy | string enum | No | day (predeterminado) u hour. | público |
| query | documentsPage | integer como string | No | 1–1000000; predeterminado 1. | público |
| query | documentsLimit | integer como string | No | 1–1000; predeterminado 1000. | público |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.period | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.summary | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.series | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.bestSeller | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.recentSales | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.documents | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.documentsLimited | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.documentPagination | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator u owner. Lee proyecciones del sistema reporting, no colecciones de pedidos en cada consulta.
- Totales abarcan todo el período aunque se paginen documentos; recentSales tiene hasta 30 filas.
- Consistencia eventual por eventos. No incluye identidad/contacto del cliente ni motivos libres.
- Anulación reduce venta comercial; conserva lo cobrado y no inventa reembolsos. documentsLimited compara el total de documentos con documentsLimit.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/sales-reports?from=2026-11-08&to=2026-11-08&groupBy=day",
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
    "period": {
      "from": "2026-11-08",
      "to": "2026-11-08",
      "timeZone": "America/Santiago"
    },
    "summary": {
      "validSalesCount": 1,
      "issuedReceiptsCount": 1,
      "commercialSalesTotal": 6500,
      "collectedTotal": 6500,
      "refundedTotal": 0,
      "netCollected": 6500,
      "averageValidSale": 6500
    },
    "series": [
      {
        "bucket": "2026-11-08",
        "amount": 6500,
        "salesCount": 1
      }
    ],
    "bestSeller": {
      "productId": "000000000000000000000001",
      "name": "Sándwich de prueba",
      "quantity": 1
    },
    "recentSales": [
      {
        "saleId": "000000000000000000000008",
        "orderId": "000000000000000000000006",
        "total": 6500,
        "settledAt": "2026-11-08T15:00:00.000Z"
      }
    ],
    "documents": [
      {
        "id": "00000000000000000000000b",
        "number": "PRUEBA-001",
        "orderId": "000000000000000000000006",
        "issuedAt": "2026-11-08T15:00:00.000Z",
        "total": 6500,
        "purchaseStatus": "payment_confirmed"
      }
    ],
    "documentsLimited": false,
    "documentPagination": {
      "page": 1,
      "limit": 1000,
      "total": 1,
      "totalPages": 1
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [reporting.test.js](../../../soporte/pruebas/reporting.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)
- [aggregation.test.js](../../../soporte/pruebas/aggregation.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s14"></a>

## S14 · Solicitar o consultar emisión del comprobante

| Aspecto | Contrato |
|---|---|
| Requisito | RF8 |
| Pantalla y acción | P04 · caja.html: Solicitar boleta; integración automática de billing. |
| Propósito | Solicitar o consultar emisión del comprobante |
| Verbo y ruta | POST /api/v1/sales/:saleId/receipt |
| Sistema custodio | billing |
| Acceso y alcance | cashier sobre venta propia; alternativa privada billing con propósito receipt. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 202, 200 · JSON |
| Código fuente | [backend/services/caja/s14-emitir-boleta.js](../../../backend/services/caja/s14-emitir-boleta.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | saleId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| body | (objeto completo) | object | Sí | Objeto vacío {}. No admite propiedades adicionales. | según la operación |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |
| header | Idempotency-Key | UUID v4 | Sí | Nueva clave por intención; misma clave y contenido para reintentar. | referencia restringida |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.job | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Idempotency-Key UUID v4 obligatorio. Cajero solo sobre ventas asociadas a su cuenta; alternativa técnica privada de billing con propósito receipt.
- Si ya existe comprobante devuelve receipt y emailDelivery con 200; si falta, encola un trabajo único con 202.
- Los eventos de pago también solicitan emisión automática. No hay aprobación manual del administrador.
- Ambiente académico: documento sin validez tributaria; queued no equivale a emitido ni a correo enviado.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Venta inexistente o de otra caja. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/sales/000000000000000000000008/receipt",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>",
    "Idempotency-Key": "71c5ad6d-8b50-4b1e-9da8-c103efef2626"
  },
  "body": {}
}
```

### Ejemplo de respuesta

HTTP **202**.

```json
{
  "data": {
    "job": {
      "id": "00000000000000000000000e",
      "type": "issue_receipt",
      "saleId": "000000000000000000000008",
      "status": "queued"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [cashier.test.js](../../../soporte/pruebas/cashier.test.js)
- [receipts.test.js](../../../soporte/pruebas/receipts.test.js)
- [receipt-systems.test.js](../../../soporte/pruebas/receipt-systems.test.js)
- [services.test.js](../../../soporte/pruebas/services.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c03"></a>

## C03 · Consultar panel de caja propio

| Aspecto | Contrato |
|---|---|
| Requisito | RF4, RF8 |
| Pantalla y acción | P04 · caja.html: ventas, pagos y comprobantes del día. |
| Propósito | Consultar panel de caja propio |
| Verbo y ruta | GET /api/v1/me/cash-register |
| Sistema custodio | payments |
| Acceso y alcance | cashier. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/cashier/consultar-caja.js](../../../backend/cashier/consultar-caja.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| query | date | string YYYY-MM-DD | Sí | Fecha en America/Santiago. | público |
| query | page | integer como string | No | 1–1000000; predeterminado 1. | público |
| query | limit | integer como string | No | 1–100; predeterminado 20. | público |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.date | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.timeZone | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.registers | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.summary | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.sales | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo cashier. El cajero se obtiene de sesión, nunca de un filtro enviado por el navegador.
- Resumen del día completo; ventas paginadas. Conserva cobros históricos aunque se haya anulado el pedido.
- Solo permite solicitar comprobante si se verifica pago aprobado y aún no existe documento.
- No devuelve RUN, correo ni domicilio del cliente.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/me/cash-register?date=2026-11-08&page=1&limit=20",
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
    "date": "2026-11-08",
    "timeZone": "America/Santiago",
    "registers": [
      {
        "id": "00000000000000000000000c",
        "name": "Caja de Prueba",
        "active": true
      }
    ],
    "summary": {
      "salesCount": 1,
      "collectedTotal": 6500,
      "issuedReceiptsCount": 0,
      "pendingReceiptsCount": 1,
      "cancelledSalesCount": 0
    },
    "sales": [
      {
        "id": "000000000000000000000008",
        "number": "VEN-000000000000000000000008",
        "total": 6500,
        "currency": "CLP",
        "confirmedAt": "2026-11-08T15:00:00.000Z",
        "cashRegisterId": "00000000000000000000000c",
        "order": {
          "number": "PED-000000000000000000000006",
          "status": "payment_confirmed"
        },
        "payment": {
          "status": "approved",
          "provider": "webpay_integration"
        },
        "canRequestReceipt": true,
        "receipt": null
      }
    ]
  },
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

- [cashier.test.js](../../../soporte/pruebas/cashier.test.js)
- [receipt-systems.test.js](../../../soporte/pruebas/receipt-systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.
