# Verificación del correo electrónico

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

[Índice general y convenciones](README.md) · [Modelos y validaciones compartidas](modelos.md)

| ID | Operación | Método y ruta | Acceso |
|---|---|---|---|
| A06 | [Solicitar código de verificación](#a06) | POST /api/v1/email-verification-requests | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| A07 | [Confirmar código de verificación](#a07) | POST /api/v1/email-verification-requests/:requestId/confirmation | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| A08 | [Reenviar código de verificación](#a08) | POST /api/v1/email-verification-requests/:requestId/resend | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| A09 | [Consultar estado de verificación](#a09) | GET /api/v1/email-verification-requests/:requestId | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |

<a id="a06"></a>

## A06 · Solicitar código de verificación

| Aspecto | Contrato |
|---|---|
| Requisito | RF5, RF11 |
| Pantalla y acción | P01/P02 · cuenta pendiente: solicitar otro proceso de verificación. |
| Propósito | Solicitar código de verificación |
| Verbo y ruta | POST /api/v1/email-verification-requests |
| Sistema custodio | clients |
| Acceso y alcance | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 202 · JSON |
| Código fuente | [backend/account/email-verification.js](../../../backend/account/email-verification.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | email | string | Sí | Correo válido de hasta 254 caracteres; normalizado a minúsculas. | personal |
| body | password | string | Sí | 8–128 caracteres. No se registra ni devuelve. | credencial de usuario |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.verification | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Requiere credenciales correctas de cliente activo y no verificado; no habilita personal.
- Espera mínima de un minuto y hasta cinco solicitudes por hora.
- El código se entrega por correo; la API solo devuelve el handle confidencial verification.requestId.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 401 | INVALID_CREDENTIALS | Credenciales incorrectas. |
| 409 | ACCOUNT_NOT_PENDING | Cuenta no apta para verificación. |
| 429 | VERIFICATION_COOLDOWN | Espera de un minuto. |
| 429 | VERIFICATION_RATE_LIMIT | Cinco envíos en una hora. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/email-verification-requests",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "email": "cliente@example.test",
    "password": "Solo-Ejemplo-2026!"
  }
}
```

### Ejemplo de respuesta

HTTP **202**.

```json
{
  "data": {
    "verification": {
      "requestId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "expiresAt": "2026-11-08T16:00:00.000Z",
      "resendAt": "2026-11-08T15:01:00.000Z",
      "resendAfterSeconds": 60,
      "deliveryStatus": "queued"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [email-verification.test.js](../../../soporte/pruebas/email-verification.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a07"></a>

## A07 · Confirmar código de verificación

| Aspecto | Contrato |
|---|---|
| Requisito | RF5, RF11 |
| Pantalla y acción | P01/P02 · formulario de código recibido por correo. |
| Propósito | Confirmar código de verificación |
| Verbo y ruta | POST /api/v1/email-verification-requests/:requestId/confirmation |
| Sistema custodio | clients |
| Acceso y alcance | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/account/email-verification.js](../../../backend/account/email-verification.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | requestId | string | Sí | 64 caracteres hexadecimales obtenidos de S04/A06/A08; no es el UUID de correlación. | handle confidencial |
| body | code | string | Sí | Exactamente seis dígitos; solo el código vigente y enviado puede confirmar. | credencial temporal |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.emailVerified | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.message | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- El código debe estar enviado, vigente y vinculado al correo actual.
- Dura diez minutos desde su generación; máximo cinco errores y uso único.
- Activa al cliente y revoca sesiones previas; no inicia sesión automáticamente.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 422 | VERIFICATION_INVALID | Código incorrecto. |
| 409 | VERIFICATION_NOT_SENT | Envío no confirmado. |
| 410 | VERIFICATION_EXPIRED | Solicitud/código vencido. |
| 410 | VERIFICATION_USED | Código ya consumido. |
| 429 | VERIFICATION_LOCKED | Intentos agotados. |
| 409 | ACCOUNT_CHANGED | La cuenta o correo cambió. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/email-verification-requests/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/confirmation",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "code": "123456"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "emailVerified": true,
    "message": "Correo verificado. Ya puedes iniciar sesión."
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [email-verification.test.js](../../../soporte/pruebas/email-verification.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a08"></a>

## A08 · Reenviar código de verificación

| Aspecto | Contrato |
|---|---|
| Requisito | RF5, RF11 |
| Pantalla y acción | P01/P02 · Reenviar código. |
| Propósito | Reenviar código de verificación |
| Verbo y ruta | POST /api/v1/email-verification-requests/:requestId/resend |
| Sistema custodio | clients |
| Acceso y alcance | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 202 · JSON |
| Código fuente | [backend/account/email-verification.js](../../../backend/account/email-verification.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | requestId | string | Sí | Handle confidencial hexadecimal de 64 caracteres. | handle confidencial |
| body | (objeto completo) | object | Sí | Objeto vacío {}. No admite propiedades adicionales. | según la operación |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.verification | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Respeta un minuto entre solicitudes y cinco envíos por hora.
- Invalida la generación anterior; conserva el mismo handle y genera un nuevo código.
- No reactiva usuarios deshabilitados ni confirma correos por sí mismo.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 410 | VERIFICATION_EXPIRED | Solicitud vencida. |
| 410 | VERIFICATION_USED | Verificación ya utilizada. |
| 429 | VERIFICATION_COOLDOWN | Espera pendiente. |
| 429 | VERIFICATION_RATE_LIMIT | Límite horario. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/email-verification-requests/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/resend",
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

HTTP **202**.

```json
{
  "data": {
    "verification": {
      "requestId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "expiresAt": "2026-11-08T16:00:00.000Z",
      "resendAt": "2026-11-08T15:01:00.000Z",
      "resendAfterSeconds": 60,
      "deliveryStatus": "queued"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [email-verification.test.js](../../../soporte/pruebas/email-verification.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a09"></a>

## A09 · Consultar estado de verificación

| Aspecto | Contrato |
|---|---|
| Requisito | RF5, RF11 |
| Pantalla y acción | P01/P02 · refrescar estado del envío/código. |
| Propósito | Consultar estado de verificación |
| Verbo y ruta | GET /api/v1/email-verification-requests/:requestId |
| Sistema custodio | clients |
| Acceso y alcance | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/account/email-verification.js](../../../backend/account/email-verification.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | requestId | string | Sí | Handle confidencial hexadecimal de 64 caracteres. | handle confidencial |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.state | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.deliveryStatus | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.codeExpiresAt | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.resendAt | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.resendAfterSeconds | number | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- No devuelve código, correo, userId ni credenciales.
- Distingue estado del desafío y estado del envío; esperar configuración no equivale a enviado.
- La consulta no consume intentos de código.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 410 | VERIFICATION_EXPIRED | Handle inexistente o vencido. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/email-verification-requests/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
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
    "state": "pending",
    "deliveryStatus": "sent",
    "codeExpiresAt": "2026-11-08T15:10:00.000Z",
    "resendAt": "2026-11-08T15:01:00.000Z",
    "resendAfterSeconds": 60
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [email-verification.test.js](../../../soporte/pruebas/email-verification.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.
