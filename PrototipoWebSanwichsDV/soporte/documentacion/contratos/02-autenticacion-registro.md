# Autenticación, registro y recuperación

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

[Índice general y convenciones](README.md) · [Modelos y validaciones compartidas](modelos.md)

| ID | Operación | Método y ruta | Acceso |
|---|---|---|---|
| S02 | [Iniciar sesión](#s02) | POST /api/v1/session | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| S03 | [Consultar sesión y obtener CSRF](#s03) | GET /api/v1/session | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| S04 | [Autorregistrar cliente](#s04) | POST /api/v1/clients | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| S05 | [Solicitar recuperación de contraseña](#s05) | POST /api/v1/password-recovery-requests | Visitante o client habilitado. |
| S12 | [Consultar validación técnica de correo](#s12) | POST /api/v1/internal/email-validations | Solo red privada: identidad clients, propósito email. |
| A05 | [Cerrar sesión](#a05) | DELETE /api/v1/session | Público de red; identidad opcional. Las mutaciones exigen CSRF. |

<a id="s02"></a>

## S02 · Iniciar sesión

| Aspecto | Contrato |
|---|---|
| Requisito | RF12 |
| Pantalla y acción | P01/P02/P03/P04 · formularios Iniciar sesión. |
| Propósito | Iniciar sesión |
| Verbo y ruta | POST /api/v1/session |
| Sistema custodio | clients |
| Acceso y alcance | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/publico/s02-iniciar-sesion.js](../../../backend/services/publico/s02-iniciar-sesion.js) |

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
| data.authenticated | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.user | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.csrfToken | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Requiere sesión anónima: una cuenta ya habilitada debe cerrar sesión antes de iniciar otra.
- Comprueba contraseña, active, emailVerified y activationStatus=ready.
- Rota la sesión y devuelve nueva cookie HttpOnly y CSRF; nunca devuelve passwordHash.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 401 | INVALID_CREDENTIALS | Correo o contraseña incorrectos. |
| 403 | ACCOUNT_NOT_READY | Cuenta no habilitada o no verificada. |
| 403 | ANONYMOUS_REQUIRED | Ya existe una sesión habilitada. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/session",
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

HTTP **200**.

| Cabecera de respuesta | Ejemplo ficticio |
|---|---|
| Set-Cookie | sid=<cookie-ficticia>; Path=/; HttpOnly; SameSite=Strict |

```json
{
  "data": {
    "authenticated": true,
    "user": {
      "id": "000000000000000000000004",
      "name": "Cliente de Prueba",
      "role": "client"
    },
    "csrfToken": "<csrf-ficticio-generado-por-el-servidor>"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [account.test.js](../../../soporte/pruebas/account.test.js)
- [privacy.test.js](../../../soporte/pruebas/privacy.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s03"></a>

## S03 · Consultar sesión y obtener CSRF

| Aspecto | Contrato |
|---|---|
| Requisito | RF12 |
| Pantalla y acción | Todas las pantallas con acceso: consultar identidad antes de operar. |
| Propósito | Consultar sesión y obtener CSRF |
| Verbo y ruta | GET /api/v1/session |
| Sistema custodio | clients |
| Acceso y alcance | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/publico/s03-consultar-sesion.js](../../../backend/services/publico/s03-consultar-sesion.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| cookie | sid | string opaca HttpOnly | No | Opcional; si falta sesión se crea una anónima. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.authenticated | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.user | null o estructura descrita en reglas | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.csrfToken | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Si no existe sesión, crea una anónima.
- Con cuenta habilitada devuelve id, name, email, role, emailVerified, address y phone cuando corresponde al cliente.
- Es una consulta pública de red: solo informa de la propia cookie; no acepta un userId.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/session",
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
    "authenticated": false,
    "user": null,
    "csrfToken": "<csrf-ficticio-de-sesion-anonima>"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [account.test.js](../../../soporte/pruebas/account.test.js)
- [privacy.test.js](../../../soporte/pruebas/privacy.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s04"></a>

## S04 · Autorregistrar cliente

| Aspecto | Contrato |
|---|---|
| Requisito | RF5, RF6, RF11 |
| Pantalla y acción | P01/P02 · Crear cuenta. |
| Propósito | Autorregistrar cliente |
| Verbo y ruta | POST /api/v1/clients |
| Sistema custodio | clients |
| Acceso y alcance | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 201 · JSON |
| Código fuente | [backend/services/publico/s04-registrar-cliente.js](../../../backend/services/publico/s04-registrar-cliente.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | run | string | Sí | RUN con verificador válido. Acepta texto con o sin puntos/guion y normaliza el valor. | personal restringido |
| body | name | string | Sí | 3–100 caracteres, sin etiquetas HTML. | personal |
| body | birthDate | string YYYY-MM-DD | Sí | Fecha válida y no futura, según America/Santiago. | personal |
| body | sex | string enum | Sí | female, male o not_specified. | personal |
| body | email | string | Sí | Correo válido, hasta 254 caracteres; debe ser único. | personal |
| body | password | string | Sí | 8–128 caracteres; se almacena como hash Argon2id. | credencial de usuario |
| body | phone | string | Sí | 9 dígitos nacionales empezando en 2–9; +56 opcional; se guarda +56 seguido de 9 dígitos. | personal |
| body | address | Address | Sí | Dirección completa; ver modelo Address. | personal restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.client | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.verification | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Crea usuario y perfil en una transacción; correo y RUN únicos.
- No acepta role, active, emailVerified ni importes del navegador.
- La cuenta queda pendiente hasta confirmar correo. Un resultado externo unknown no activa la cuenta.
- El trabajo de envío se conserva aunque Gmail todavía no esté habilitado.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 403 | ANONYMOUS_REQUIRED | Cuenta habilitada ya iniciada. |
| 409 | EMAIL_ALREADY_USED | Correo registrado. |
| 409 | RUN_ALREADY_USED | RUN registrado. |
| 429 | VERIFICATION_COOLDOWN | Solicitud demasiado frecuente. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/clients",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "run": "111111111",
    "name": "Cliente de Prueba",
    "birthDate": "2000-01-01",
    "sex": "not_specified",
    "email": "cliente@example.test",
    "password": "Solo-Ejemplo-2026!",
    "phone": "912345678",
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

HTTP **201**.

```json
{
  "data": {
    "client": {
      "id": "000000000000000000000004",
      "name": "Cliente de Prueba",
      "email": "cliente@example.test",
      "role": "client",
      "status": "pending_verification",
      "emailVerified": false
    },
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

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [email-verification.test.js](../../../soporte/pruebas/email-verification.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s05"></a>

## S05 · Solicitar recuperación de contraseña

| Aspecto | Contrato |
|---|---|
| Requisito | RF12 |
| Pantalla y acción | P01/P02 · Olvidaste tu contraseña. |
| Propósito | Solicitar recuperación de contraseña |
| Verbo y ruta | POST /api/v1/password-recovery-requests |
| Sistema custodio | clients |
| Acceso y alcance | Visitante o client habilitado. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 202 · JSON |
| Código fuente | [backend/services/publico/s05-solicitar-recuperacion.js](../../../backend/services/publico/s05-solicitar-recuperacion.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | email | string | Sí | Correo válido, hasta 254 caracteres; normalizado a minúsculas. | personal |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.message | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Disponible para visitante o cliente; no para personal con sesión habilitada.
- La respuesta no distingue correo existente de inexistente.
- Si existe cuenta, crea un trabajo de recuperación y enlace de un solo uso; no devuelve el enlace ni una contraseña.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/password-recovery-requests",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "email": "cliente@example.test"
  }
}
```

### Ejemplo de respuesta

HTTP **202**.

```json
{
  "data": {
    "message": "Si existe una cuenta asociada a ese correo, recibirás instrucciones para recuperar tu contraseña."
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [integration-security.test.js](../../../soporte/pruebas/integration-security.test.js)
- [mail.test.js](../../../soporte/pruebas/mail.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s12"></a>

## S12 · Consultar validación técnica de correo

| Aspecto | Contrato |
|---|---|
| Requisito | RF11 |
| Pantalla y acción | T01 · integración del sistema clients; no es formulario público. |
| Propósito | Consultar validación técnica de correo |
| Verbo y ruta | POST /api/v1/internal/email-validations |
| Sistema custodio | clients |
| Acceso y alcance | Solo red privada: identidad clients, propósito email. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/interno/s12-validar-correo.js](../../../backend/services/interno/s12-validar-correo.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | email | string | Sí | Correo válido, hasta 254 caracteres; normalizado a minúsculas. | personal |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Authorization | Bearer | Sí | Credencial privada de propósito email, además de mTLS/JWT técnico; no una cookie de cliente. | secreto de integración |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.email | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.result | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.exists | null o estructura descrita en reglas | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.active | null o estructura descrita en reglas | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.checkedAt | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo red privada, identidad clients y propósito email. El edge rechaza la ruta técnica.
- unknown no prueba existencia, actividad ni propiedad; la activación requiere código/enlace.
- No permite marcar manualmente un correo como verificado.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 403 | PRIVATE_ROUTE_REQUIRED | Intento desde el navegador o edge público. |
| 403 | SERVICE_CALLER_FORBIDDEN | Sistema técnico equivocado. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/internal/email-validations",
  "headers": {
    "Accept": "application/json",
    "Content-Type": "application/json",
    "Authorization": "Bearer <referencia-email-configurada-en-servidor>",
    "X-Sandwich-Caller": "clients",
    "X-Sandwich-Service-Authorization": "Bearer <jwt-tecnico-ficticio-de-alcance-limitado>"
  },
  "body": {
    "email": "cliente@example.test"
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "email": "cliente@example.test",
    "result": "unknown",
    "exists": null,
    "active": null,
    "checkedAt": "2026-11-08T15:00:00.000Z"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a05"></a>

## A05 · Cerrar sesión

| Aspecto | Contrato |
|---|---|
| Requisito | RF12, Ampliación Mi cuenta |
| Pantalla y acción | P01/P03/P04 · Cerrar sesión. |
| Propósito | Cerrar sesión |
| Verbo y ruta | DELETE /api/v1/session |
| Sistema custodio | clients |
| Acceso y alcance | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/account/profile.js](../../../backend/account/profile.js) |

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
| data.authenticated | boolean | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.user | null o estructura descrita en reglas | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.csrfToken | string | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Invalida la sesión anterior y emite una anónima nueva.
- Aunque la política sea public, DELETE sigue requiriendo origen y CSRF válidos.
- El navegador sustituye su cookie; una cookie anterior no conserva el acceso.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "DELETE",
  "url": "/api/v1/session",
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
    "authenticated": false,
    "user": null,
    "csrfToken": "<nuevo-csrf-ficticio-anonimo>"
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [account.test.js](../../../soporte/pruebas/account.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)
- [private-http.test.js](../../../soporte/pruebas/private-http.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.
