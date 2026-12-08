# Catálogo, productos y sucursales

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

[Índice general y convenciones](README.md) · [Modelos y validaciones compartidas](modelos.md)

| ID | Operación | Método y ruta | Acceso |
|---|---|---|---|
| S01 | [Consultar catálogo](#s01) | GET /api/v1/products | Público; scope=admin requiere administrator/owner. |
| S10 | [Agregar producto](#s10) | POST /api/v1/products | administrator. Ver alcance y reglas de esta ficha. |
| S11 | [Actualizar producto](#s11) | PUT /api/v1/products/:productId | administrator. Ver alcance y reglas de esta ficha. |
| C01 | [Consultar sucursales y promociones](#c01) | GET /api/v1/catalog-context | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| C07 | [Consultar productos por lote](#c07) | GET /api/v1/products/lookup | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| S21 | [Consultar stock por sucursal](#s21) | GET /api/v1/inventory | administrator. Ver alcance y reglas de esta ficha. |
| S22 | [Ajustar stock de sucursal](#s22) | POST /api/v1/inventory/adjustments | administrator. Ver alcance y reglas de esta ficha. |

<a id="s01"></a>

## S01 · Consultar catálogo

| Aspecto | Contrato |
|---|---|
| Requisito | RF1, RF7 |
| Pantalla y acción | P01 · Pedir.html: cargar y filtrar el menú; P03 · admin.html: consultar catálogo administrativo. |
| Propósito | Consultar catálogo |
| Verbo y ruta | GET /api/v1/products |
| Sistema custodio | inventory |
| Acceso y alcance | Público; scope=admin requiere administrator/owner. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/publico/s01-consultar-catalogo.js](../../../backend/services/publico/s01-consultar-catalogo.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| query | page | integer como string | No | 1–1000000; predeterminado 1. | público |
| query | limit | integer como string | No | 1–100; predeterminado 20. | público |
| query | scope | string enum | No | public (predeterminado) o admin. | público |
| query | available | boolean como string | No | true/false; el catálogo público rechaza false. | público |
| query | visible | boolean como string | No | true/false, solo scope=admin. | administrativo |
| query | branchId | string ObjectId | No | Sucursal activa; en el catálogo público añade la disponibilidad de inventario para ese local. | público |
| query | category | string enum | No | sandwiches/wraps/drinks. | público |
| query | q | string | No | 1–100 caracteres; búsqueda literal en nombre/etiquetas. | público |
| query | tags | string o array | No | Hasta 20 etiquetas únicas de 1–24 caracteres. | público |
| cookie | sid | string opaca HttpOnly | No | Obligatoria para scope=admin; opcional para catálogo público. Gestionada por el navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- El catálogo público solo devuelve productos visibles y disponibles.
- Cuando se envía branchId en la consulta pública, cada producto incluye branchAvailable y branchAvailableQuantity, calculados desde inventoryLevels de esa sucursal; la cantidad representa unidades no reservadas en el momento de la consulta.
- scope=admin exige administrator u owner; agrega visible, displayOrder, image.id y fechas.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 400 | VALIDATION_ERROR | Filtros públicos o consulta inválidos. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/products?available=true&page=1&limit=20&branchId=000000000000000000000002",
  "headers": {
    "Accept": "application/json"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": [
    {
      "id": "000000000000000000000001",
      "name": "Sándwich de prueba",
      "description": "Producto ficticio para documentar el contrato.",
      "price": 6500,
      "category": "sandwiches",
      "tags": [
        "Palta"
      ],
      "available": true,
      "image": {
        "url": "/media/00000000000000000000000a"
      },
      "branchAvailable": true,
      "branchAvailableQuantity": 5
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
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s10"></a>

## S10 · Agregar producto

| Aspecto | Contrato |
|---|---|
| Requisito | RF7, RF10 |
| Pantalla y acción | P03 · admin.html: formulario Agregar producto. |
| Propósito | Agregar producto |
| Verbo y ruta | POST /api/v1/products |
| Sistema custodio | inventory |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 201 · JSON |
| Código fuente | [backend/services/administracion/s10-agregar-producto.js](../../../backend/services/administracion/s10-agregar-producto.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | name | string | Sí | 3–60 caracteres; no se exige nombre único. | público al publicar |
| body | description | string | Sí | 5–280 caracteres. | público al publicar |
| body | price | integer | Sí | CLP: 100–1000000. | público al publicar |
| body | category | string enum | Sí | sandwiches, wraps o drinks. | público al publicar |
| body | tags | array de strings | Sí | Máximo 8 etiquetas únicas; cada una de 1–24 caracteres. | público al publicar |
| body | visible | boolean | Sí | Control de publicación. | administrativo |
| body | available | boolean | Sí | Disponibilidad de compra. | público al publicar |
| body | image | object | Sí | Nueva: mimeType permitido y dataBase64; reutilizada: id de la imagen del mismo producto. S10 exige nueva. Ver notas de imágenes. | imagen pública y entrada administrativa |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.product | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- La imagen se valida realmente y se convierte a WebP; máximo 2 MiB, 4096×4096 y una página.
- Solo JPEG, PNG, WEBP o AVIF; un alta no acepta image.id.
- El servidor asigna ID y orden de catálogo y registra auditoría.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 422 | VALIDATION_ERROR | Imagen, campos o referencia no válidos. |
| 413 | PAYLOAD_TOO_LARGE | Imagen demasiado grande. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/products",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "name": "Sándwich de prueba",
    "description": "Producto ficticio para documentar el contrato.",
    "price": 6500,
    "category": "sandwiches",
    "tags": [
      "Palta"
    ],
    "available": true,
    "visible": true,
    "image": {
      "mimeType": "image/png",
      "dataBase64": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWN4udYUAAROAcx4A7KnAAAAAElFTkSuQmCC"
    }
  }
}
```

### Ejemplo de respuesta

HTTP **201**.

```json
{
  "data": {
    "product": {
      "id": "000000000000000000000001",
      "name": "Sándwich de prueba",
      "description": "Producto ficticio para documentar el contrato.",
      "price": 6500,
      "category": "sandwiches",
      "tags": [
        "Palta"
      ],
      "available": true,
      "image": {
        "url": "/media/00000000000000000000000a",
        "id": "00000000000000000000000a"
      },
      "visible": true,
      "displayOrder": 18,
      "createdAt": "2026-11-08T15:00:00.000Z",
      "updatedAt": "2026-11-08T15:00:00.000Z"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s11"></a>

## S11 · Actualizar producto

| Aspecto | Contrato |
|---|---|
| Requisito | RF7, RF10 |
| Pantalla y acción | P03 · admin.html: editar producto, visibilidad o disponibilidad. |
| Propósito | Actualizar producto |
| Verbo y ruta | PUT /api/v1/products/:productId |
| Sistema custodio | inventory |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/administracion/s11-actualizar-producto.js](../../../backend/services/administracion/s11-actualizar-producto.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | productId | string | Sí | ObjectId hexadecimal de 24 caracteres. | público |
| body | name | string | Sí | 3–60 caracteres; no se exige nombre único. | público al publicar |
| body | description | string | Sí | 5–280 caracteres. | público al publicar |
| body | price | integer | Sí | CLP: 100–1000000. | público al publicar |
| body | category | string enum | Sí | sandwiches, wraps o drinks. | público al publicar |
| body | tags | array de strings | Sí | Máximo 8 etiquetas únicas; cada una de 1–24 caracteres. | público al publicar |
| body | visible | boolean | Sí | Control de publicación. | administrativo |
| body | available | boolean | Sí | Disponibilidad de compra. | público al publicar |
| body | image | object | Sí | Nueva: mimeType permitido y dataBase64; reutilizada: id de la imagen del mismo producto. S10 exige nueva. Ver notas de imágenes. | imagen pública y entrada administrativa |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.product | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- PUT exige la representación editable completa; no es una actualización parcial arbitraria.
- image.id debe pertenecer al producto o se aporta una nueva imagen.
- Conserva ID, historial y displayOrder; audita el cambio.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Producto inexistente. |
| 422 | REFERENCE_INVALID | Imagen ajena al producto. |
| 413 | PAYLOAD_TOO_LARGE | Imagen demasiado grande. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "PUT",
  "url": "/api/v1/products/000000000000000000000001",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "name": "Sándwich de prueba",
    "description": "Producto ficticio para documentar el contrato.",
    "price": 6500,
    "category": "sandwiches",
    "tags": [
      "Palta"
    ],
    "available": true,
    "visible": true,
    "image": {
      "id": "00000000000000000000000a"
    }
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "product": {
      "id": "000000000000000000000001",
      "name": "Sándwich de prueba",
      "description": "Producto ficticio para documentar el contrato.",
      "price": 6500,
      "category": "sandwiches",
      "tags": [
        "Palta"
      ],
      "available": true,
      "image": {
        "url": "/media/00000000000000000000000a",
        "id": "00000000000000000000000a"
      },
      "visible": true,
      "displayOrder": 18,
      "createdAt": "2026-11-08T15:00:00.000Z",
      "updatedAt": "2026-11-08T15:00:00.000Z"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c01"></a>

## C01 · Consultar sucursales y promociones

| Aspecto | Contrato |
|---|---|
| Requisito | RF1, RF7, Regla de cobertura |
| Pantalla y acción | P01/P02 · Pedir.html y checkout.html: promociones y lista de sucursales. |
| Propósito | Consultar sucursales y promociones |
| Verbo y ruta | GET /api/v1/catalog-context |
| Sistema custodio | inventory |
| Acceso y alcance | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/systems/context-routes.js](../../../backend/systems/context-routes.js) |

### Entrada

No admite cuerpo ni parámetros de consulta; solo las cabeceras de sesión/transporte que correspondan.

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.branches | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.promotions | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Devuelve sucursales activas y promociones activas dentro de startsAt/endsAt.
- La consulta no garantiza por sí sola aplicabilidad de una promoción: S06 comprueba también weekday y demás reglas.
- Las coordenadas devueltas corresponden a locales comerciales, no al domicilio de un cliente.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/catalog-context",
  "headers": {
    "Accept": "application/json"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "branches": [
      {
        "id": "000000000000000000000002",
        "slug": "local-prueba",
        "name": "Local de Prueba",
        "address": {
          "street": "Avenida de Prueba 450",
          "commune": "Recoleta"
        },
        "pickupEnabled": true,
        "deliveryEnabled": true,
        "latitude": -33.42761,
        "longitude": -70.6467278,
        "deliveryRadiusKm": 3
      }
    ],
    "promotions": [
      {
        "id": "00000000000000000000000d",
        "name": "Promoción de prueba",
        "productId": "000000000000000000000001",
        "requiredUnits": 2,
        "chargedUnits": 1,
        "weekday": 2
      }
    ]
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)
- [checkout-ui.test.js](../../../soporte/pruebas/checkout-ui.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="c07"></a>

## C07 · Consultar productos por lote

| Aspecto | Contrato |
|---|---|
| Requisito | RF1, M8 agregación |
| Pantalla y acción | P02/GraphQL · recuperar imágenes y detalles públicos de productos de un pedido. |
| Propósito | Consultar productos por lote |
| Verbo y ruta | GET /api/v1/products/lookup |
| Sistema custodio | inventory |
| Acceso y alcance | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/systems/context-routes.js](../../../backend/systems/context-routes.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| query | ids | string | Sí | 1–100 ObjectId hexadecimales separados por comas. | público |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo devuelve productos visible=true; puede incluir available=false. S06 determina si se pueden comprar.
- No garantiza orden ni una fila por ID: el consumidor reconstruye el lote por id.
- No devuelve campos administrativos ni garantiza stock.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/products/lookup?ids=000000000000000000000001",
  "headers": {
    "Accept": "application/json"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": [
    {
      "id": "000000000000000000000001",
      "name": "Sándwich de prueba",
      "description": "Producto ficticio para documentar el contrato.",
      "price": 6500,
      "category": "sandwiches",
      "tags": [
        "Palta"
      ],
      "available": true,
      "image": {
        "url": "/media/00000000000000000000000a"
      }
    }
  ],
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [aggregation.test.js](../../../soporte/pruebas/aggregation.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s21"></a>

## S21 · Consultar stock por sucursal

| Aspecto | Contrato |
|---|---|
| Requisito | RF1, RF7 |
| Pantalla y acción | P03 · admin.html: disponibilidad y stock por sucursal. |
| Propósito | Consultar stock por sucursal |
| Verbo y ruta | GET /api/v1/inventory |
| Sistema custodio | inventory |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/administracion/s21-consultar-stock.js](../../../backend/services/administracion/s21-consultar-stock.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| query | branchId | string ObjectId | Sí | Sucursal cuyo stock se consulta. | público |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.branch | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.items | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator. Lista los productos y su nivel de inventario para la sucursal seleccionada.
- quantity es el total físico configurado y reserved las unidades apartadas; disponible para nuevas compras es quantity menos reserved.
- Una fila sin configuración se devuelve con configured=false, quantity=0 y reserved=0.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | La sucursal no está disponible. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/inventory?branchId=000000000000000000000002",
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
    "branch": {
      "id": "000000000000000000000002",
      "name": "Local de Prueba"
    },
    "items": [
      {
        "productId": "000000000000000000000001",
        "name": "Sándwich de prueba",
        "category": "sandwiches",
        "image": "/media/00000000000000000000000a",
        "visible": true,
        "catalogAvailable": true,
        "configured": true,
        "quantity": 5,
        "reserved": 1
      }
    ]
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)
- [services.test.js](../../../soporte/pruebas/services.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s22"></a>

## S22 · Ajustar stock de sucursal

| Aspecto | Contrato |
|---|---|
| Requisito | RF7, RF10 |
| Pantalla y acción | P03 · admin.html: botones +/- para ajustar unidades disponibles. |
| Propósito | Ajustar stock de sucursal |
| Verbo y ruta | POST /api/v1/inventory/adjustments |
| Sistema custodio | inventory |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/administracion/s22-ajustar-stock.js](../../../backend/services/administracion/s22-ajustar-stock.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.item | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator. delta debe ser un entero distinto de cero entre -10000 y 10000.
- Ajuste transaccional y auditado por sucursal/producto; no permite descontar más unidades que las existentes.
- El cambio persiste en inventoryLevels.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | La sucursal o producto no está disponible. |
| 409 | STOCK_ADJUSTMENT_CONFLICT | Stock insuficiente o cambió durante el ajuste. |
| 422 | VALIDATION_ERROR | Campos de ajuste no válidos. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/inventory/adjustments",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "branchId": "000000000000000000000002",
    "productId": "000000000000000000000001",
    "delta": 2
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "item": {
      "productId": "000000000000000000000001",
      "name": "Sándwich de prueba",
      "quantity": 7,
      "reserved": 1,
      "configured": true
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)
- [services.test.js](../../../soporte/pruebas/services.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.
