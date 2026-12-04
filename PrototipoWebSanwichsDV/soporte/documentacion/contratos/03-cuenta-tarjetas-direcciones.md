# Mi cuenta, tarjetas y direcciones

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

[Índice general y convenciones](README.md) · [Modelos y validaciones compartidas](modelos.md)

| ID | Operación | Método y ruta | Acceso |
|---|---|---|---|
| A01 | [Modificar el perfil propio](#a01) | PUT /api/v1/me/profile | client, administrator, owner, cashier, dispatch. Ver alcance y reglas de esta ficha. |
| A02 | [Consultar tarjetas propias](#a02) | GET /api/v1/me/payment-methods | client. Ver alcance y reglas de esta ficha. |
| A03 | [Iniciar inscripción de tarjeta de prueba](#a03) | POST /api/v1/me/payment-method-enrollments | client. Ver alcance y reglas de esta ficha. |
| A04 | [Eliminar tarjeta propia](#a04) | DELETE /api/v1/me/payment-methods/:cardId | client. Ver alcance y reglas de esta ficha. |
| A10 | [Validar dirección de cliente](#a10) | POST /api/v1/address-validations | client. Ver alcance y reglas de esta ficha. |

<a id="a01"></a>

## A01 · Modificar el perfil propio

| Aspecto | Contrato |
|---|---|
| Requisito | RF5, RF10, Ampliación Mi cuenta |
| Pantalla y acción | P01/P02 · Mi cuenta: guardar nombre y dirección. |
| Propósito | Modificar el perfil propio |
| Verbo y ruta | PUT /api/v1/me/profile |
| Sistema custodio | clients |
| Acceso y alcance | client, administrator, owner, cashier, dispatch. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/account/profile.js](../../../backend/account/profile.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | name | string | Sí | 3–100 caracteres, sin etiquetas HTML. | personal |
| body | address | Address | No | Obligatoria para client; prohibida para personal interno. No permite cambiar correo, rol ni estado. | personal restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.user | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Para client exige address; para personal interno solo admite nombre.
- La identidad se obtiene de sesión; no se puede elegir otra cuenta ni cambiar rol/correo.
- Con Geoapify, validationId debe pertenecer a la cuenta y dirección y estar confirmado; las coordenadas oficiales se obtienen en el servidor.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 409 | CLIENT_PROFILE_MISSING | Perfil de cliente incompleto. |
| 422 | ADDRESS_VALIDATION_REQUIRED | Punto no confirmado, alterado o vencido. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "PUT",
  "url": "/api/v1/me/profile",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "name": "Cliente de Prueba",
    "address": {
      "street": "Calle de Prueba 123",
      "apartment": "Departamento 501",
      "commune": "Recoleta",
      "province": "Santiago",
      "region": "Metropolitana de Santiago"
    }
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "user": {
      "id": "000000000000000000000004",
      "name": "Cliente de Prueba",
      "email": "cliente@example.test",
      "role": "client",
      "emailVerified": true,
      "address": {
        "street": "Calle de Prueba 123",
        "apartment": "Departamento 501",
        "commune": "Recoleta",
        "province": "Santiago",
        "region": "Metropolitana de Santiago"
      },
      "phone": "+56912345678"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [account.test.js](../../../soporte/pruebas/account.test.js)
- [geocoding.test.js](../../../soporte/pruebas/geocoding.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a02"></a>

## A02 · Consultar tarjetas propias

| Aspecto | Contrato |
|---|---|
| Requisito | Ampliación tarjetas |
| Pantalla y acción | P01/P02 · Mi cuenta: Mis tarjetas. |
| Propósito | Consultar tarjetas propias |
| Verbo y ruta | GET /api/v1/me/payment-methods |
| Sistema custodio | clients |
| Acceso y alcance | client. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/account/cards.js](../../../backend/account/cards.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.cards | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.enrollmentAvailable | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.environment | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo la cuenta client consulta sus referencias guardadas.
- No devuelve PAN, CVV, tbk_user, claves, hash ni token de proveedor.
- enrollmentAvailable refleja si el proveedor de pruebas está configurado.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/me/payment-methods",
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
    "cards": [
      {
        "id": "000000000000000000000009",
        "brand": "Visa",
        "last4": "6623",
        "environment": "integration",
        "removalPending": false
      }
    ],
    "enrollmentAvailable": true,
    "environment": "integration"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [account.test.js](../../../soporte/pruebas/account.test.js)
- [privacy.test.js](../../../soporte/pruebas/privacy.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a03"></a>

## A03 · Iniciar inscripción de tarjeta de prueba

| Aspecto | Contrato |
|---|---|
| Requisito | Ampliación tarjetas |
| Pantalla y acción | P01/P02 · Mi cuenta: Añadir tarjeta. |
| Propósito | Iniciar inscripción de tarjeta de prueba |
| Verbo y ruta | POST /api/v1/me/payment-method-enrollments |
| Sistema custodio | clients |
| Acceso y alcance | client. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 201, 202 · JSON |
| Código fuente | [backend/account/cards.js](../../../backend/account/cards.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | (objeto completo) | object | Sí | Objeto vacío {}. No admite propiedades adicionales. | según la operación |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.action | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.status | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo integración, con consentimiento solicitado por la interfaz; no recibe datos bancarios en el cuerpo.
- Un intento activo por cuenta; si ya existe tarjeta debe eliminarse antes.
- 202 representa starting; action puede ser null mientras se prepara o procesa.
- La confirmación ocurre en el retorno privado del proveedor; un resultado incierto no se confirma a ciegas otra vez.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 409 | CARD_ALREADY_SAVED | Ya existe tarjeta guardada. |
| 409 | ENROLLMENT_EXPIRED | Preparación o inscripción vencida. |
| 503 | CARD_PROVIDER_UNAVAILABLE | Integración no disponible. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/me/payment-method-enrollments",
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

HTTP **201**.

```json
{
  "data": {
    "action": {
      "type": "redirect",
      "url": "http://127.0.0.1:3000/integrations/oneclick/000000000000000000000009"
    },
    "status": "pending"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [account.test.js](../../../soporte/pruebas/account.test.js)
- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a04"></a>

## A04 · Eliminar tarjeta propia

| Aspecto | Contrato |
|---|---|
| Requisito | Ampliación tarjetas |
| Pantalla y acción | P01/P02 · Mi cuenta: confirmar eliminación de tarjeta. |
| Propósito | Eliminar tarjeta propia |
| Verbo y ruta | DELETE /api/v1/me/payment-methods/:cardId |
| Sistema custodio | clients |
| Acceso y alcance | client. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/account/cards.js](../../../backend/account/cards.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | cardId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| body | (objeto completo) | object | Sí | Objeto vacío {}. No admite propiedades adicionales. | según la operación |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.removed | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- cardId debe pertenecer al usuario.
- Primero solicita eliminación al proveedor; un fallo conserva la referencia cifrada con removalPending para reintentar.
- No elimina pagos, ventas ni comprobantes históricos.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Tarjeta inexistente o ajena. |
| 503 | CARD_PROVIDER_UNAVAILABLE | No se confirmó la eliminación en el proveedor. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "DELETE",
  "url": "/api/v1/me/payment-methods/000000000000000000000009",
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
    "removed": true
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [account.test.js](../../../soporte/pruebas/account.test.js)
- [privacy.test.js](../../../soporte/pruebas/privacy.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a10"></a>

## A10 · Validar dirección de cliente

| Aspecto | Contrato |
|---|---|
| Requisito | RF5, Regla de cobertura |
| Pantalla y acción | P01/P02 · perfil y checkout: Validar dirección. |
| Propósito | Validar dirección de cliente |
| Verbo y ruta | POST /api/v1/address-validations |
| Sistema custodio | clients |
| Acceso y alcance | client. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/geocoding/service.js](../../../backend/geocoding/service.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | address | object | Sí | Solo street (5–160), commune/province/region (2–80); no enviar coordenadas, departamento ni propiedades extra a este buscador. | personal restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.candidates | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.cached | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.attribution | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo client autenticado. El servidor consulta Geoapify, aplica caché y control diario.
- La respuesta contiene referencias opacas, no coordenadas arbitrarias aceptadas del navegador.
- Elegir un candidato no demuestra cobertura: S06 compara la ubicación con el local y el radio de 3 km.
- Resultados de búsqueda en caché por 30 días; referencias personales de validación por 90 días.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 503 | GEOCODING_NOT_CONFIGURED | Proveedor o configuración no preparados. |
| 429 | GEOCODING_DAILY_LIMIT | Cuota diaria alcanzada. |
| 429 | GEOCODING_BUSY | Hay consultas simultáneas pendientes. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/address-validations",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "address": {
      "street": "Calle de Prueba 123",
      "commune": "Recoleta",
      "province": "Santiago",
      "region": "Metropolitana de Santiago"
    }
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "candidates": [
      {
        "validationId": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "label": "Calle de Prueba 123, Recoleta, Chile",
        "expiresAt": "2027-02-06T15:00:00.000Z"
      }
    ],
    "cached": false,
    "attribution": "Geoapify · © OpenStreetMap contributors"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [geocoding.test.js](../../../soporte/pruebas/geocoding.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)
- [location-ui.test.js](../../../soporte/pruebas/location-ui.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.
