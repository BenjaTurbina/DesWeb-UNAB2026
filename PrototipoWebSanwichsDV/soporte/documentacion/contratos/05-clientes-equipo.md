# Administración de clientes y equipo

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

[Índice general y convenciones](README.md) · [Modelos y validaciones compartidas](modelos.md)

| ID | Operación | Método y ruta | Acceso |
|---|---|---|---|
| S15 | [Consultar cuentas del equipo](#s15) | GET /api/v1/users | administrator. Ver alcance y reglas de esta ficha. |
| S16 | [Crear cuenta del equipo](#s16) | POST /api/v1/users | administrator. Ver alcance y reglas de esta ficha. |
| S17 | [Modificar cuenta del equipo](#s17) | PUT /api/v1/users/:userId | administrator. Ver alcance y reglas de esta ficha. |
| A11 | [Consultar directorio de clientes](#a11) | GET /api/v1/admin/clients | administrator. Ver alcance y reglas de esta ficha. |
| A12 | [Obtener detalle de cliente para edición](#a12) | GET /api/v1/admin/clients/:clientId | administrator. Ver alcance y reglas de esta ficha. |
| A13 | [Registrar cliente desde el local](#a13) | POST /api/v1/admin/clients | administrator. Ver alcance y reglas de esta ficha. |
| A14 | [Modificar cliente desde administración](#a14) | PUT /api/v1/admin/clients/:clientId | administrator. Ver alcance y reglas de esta ficha. |
| A15 | [Solicitar reenvío de activación de cliente](#a15) | POST /api/v1/admin/clients/:clientId/activation | administrator. Ver alcance y reglas de esta ficha. |

<a id="s15"></a>

## S15 · Consultar cuentas del equipo

| Aspecto | Contrato |
|---|---|
| Requisito | RF10, RF12 |
| Pantalla y acción | P03 · admin.html: directorio del equipo. |
| Propósito | Consultar cuentas del equipo |
| Verbo y ruta | GET /api/v1/users |
| Sistema custodio | clients |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/administracion/s15-consultar-usuarios.js](../../../backend/services/administracion/s15-consultar-usuarios.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| query | page | integer como string | No | 1–1000000; predeterminado 1. | público |
| query | limit | integer como string | No | 1–100; predeterminado 20. | público |
| query | q | string | No | 1–100 caracteres; nombre o correo. | personal |
| query | role | string enum | No | administrator/cashier/dispatch/owner. | administrativo |
| query | active | boolean como string | No | true/false. | administrativo |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator. Excluye clientes; para ellos se usa A11.
- No devuelve hashes ni datos del perfil de cliente.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/users?page=1&limit=20",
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
      "id": "000000000000000000000003",
      "name": "Despacho de Prueba",
      "email": "despacho@example.test",
      "role": "dispatch",
      "active": true,
      "activationStatus": "pending",
      "emailVerified": false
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

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s16"></a>

## S16 · Crear cuenta del equipo

| Aspecto | Contrato |
|---|---|
| Requisito | RF10, RF12 |
| Pantalla y acción | P03 · admin.html: Crear usuario. |
| Propósito | Crear cuenta del equipo |
| Verbo y ruta | POST /api/v1/users |
| Sistema custodio | clients |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 201 · JSON |
| Código fuente | [backend/services/administracion/s16-crear-usuario.js](../../../backend/services/administracion/s16-crear-usuario.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | name | string | Sí | 3–100 caracteres. | personal |
| body | email | string | Sí | Correo válido hasta 254 caracteres; único. | personal |
| body | role | string enum | Sí | administrator, cashier, dispatch u owner. No admite client. | administrativo |
| body | active | boolean | Sí | Habilitar no reemplaza la verificación del correo ni la creación de contraseña. | administrativo |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.user | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Crea cuenta pendiente sin contraseña conocida por el administrador y encola activate_staff.
- El titular confirma correo y establece su contraseña con un enlace de un solo uso.
- Solo roles internos; no es el alta de cliente.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 409 | EMAIL_ALREADY_USED | Correo ya registrado. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/users",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "name": "Despacho de Prueba",
    "email": "despacho@example.test",
    "role": "dispatch",
    "active": true
  }
}
```

### Ejemplo de respuesta

HTTP **201**.

```json
{
  "data": {
    "user": {
      "id": "000000000000000000000003",
      "name": "Despacho de Prueba",
      "email": "despacho@example.test",
      "role": "dispatch",
      "active": true,
      "activationStatus": "pending",
      "emailVerified": false
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="s17"></a>

## S17 · Modificar cuenta del equipo

| Aspecto | Contrato |
|---|---|
| Requisito | RF10, RF12 |
| Pantalla y acción | P03 · admin.html: editar usuario, perfil o acceso. |
| Propósito | Modificar cuenta del equipo |
| Verbo y ruta | PUT /api/v1/users/:userId |
| Sistema custodio | clients |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/services/administracion/s17-actualizar-usuario.js](../../../backend/services/administracion/s17-actualizar-usuario.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | userId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| body | name | string | Sí | 3–100 caracteres. | personal |
| body | email | string | Sí | Correo válido hasta 254 caracteres; único. | personal |
| body | role | string enum | Sí | administrator, cashier, dispatch u owner. No admite client. | administrativo |
| body | active | boolean | Sí | Habilitar no reemplaza la verificación del correo ni la creación de contraseña. | administrativo |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.user | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- PUT exige name, email, role y active.
- Debe quedar al menos un administrador activo, verificado, listo y con contraseña.
- Cambiar correo vuelve la activación pendiente; deshabilitar, cambiar rol o correo revoca sesiones.
- No transforma cuentas client en personal.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Cuenta de equipo no disponible. |
| 409 | LAST_ADMIN_REQUIRED | Se perdería el último administrador habilitado. |
| 409 | EMAIL_ALREADY_USED | Correo ya registrado. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "PUT",
  "url": "/api/v1/users/000000000000000000000003",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "name": "Despacho de Prueba",
    "email": "despacho@example.test",
    "role": "dispatch",
    "active": true
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "user": {
      "id": "000000000000000000000003",
      "name": "Despacho de Prueba",
      "email": "despacho@example.test",
      "role": "dispatch",
      "active": true,
      "activationStatus": "pending",
      "emailVerified": false
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [services.test.js](../../../soporte/pruebas/services.test.js)
- [permissions.test.js](../../../soporte/pruebas/permissions.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a11"></a>

## A11 · Consultar directorio de clientes

| Aspecto | Contrato |
|---|---|
| Requisito | RF6, RF10 |
| Pantalla y acción | P03 · admin.html#clientes: buscar clientes. |
| Propósito | Consultar directorio de clientes |
| Verbo y ruta | GET /api/v1/admin/clients |
| Sistema custodio | clients |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/account/clients.js](../../../backend/account/clients.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| query | page | integer como string | No | 1–1000000; predeterminado 1. | público |
| query | limit | integer como string | No | 1–100; predeterminado 20. | público |
| query | q | string | No | 1–100 caracteres; nombre o correo. | personal |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data | array | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator. RUN enmascarado en el listado.
- No devuelve dirección, teléfono, nacimiento, contraseña ni tokens en este listado.
- La búsqueda se aplica a name/email, no a RUN.

### Errores relevantes

Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/admin/clients?page=1&limit=20",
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
      "id": "000000000000000000000004",
      "name": "Cliente de Prueba",
      "email": "cliente@example.test",
      "role": "client",
      "active": true,
      "activationStatus": "pending",
      "emailVerified": false,
      "run": "11111.xxx-x"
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

- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a12"></a>

## A12 · Obtener detalle de cliente para edición

| Aspecto | Contrato |
|---|---|
| Requisito | RF6, RF10 |
| Pantalla y acción | P03 · admin.html#clientes: Editar cliente. |
| Propósito | Obtener detalle de cliente para edición |
| Verbo y ruta | GET /api/v1/admin/clients/:clientId |
| Sistema custodio | clients |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/account/clients.js](../../../backend/account/clients.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | clientId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.client | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator y solo cuentas role=client con perfil existente.
- Devuelve RUN completo y datos de contacto necesarios para el mantenedor autorizado.
- No devuelve passwordHash, sesiones ni referencias bancarias.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Cliente o perfil inexistente. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "GET",
  "url": "/api/v1/admin/clients/000000000000000000000004",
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
    "client": {
      "id": "000000000000000000000004",
      "name": "Cliente de Prueba",
      "email": "cliente@example.test",
      "role": "client",
      "active": true,
      "activationStatus": "pending",
      "emailVerified": false,
      "run": "11111111-1",
      "birthDate": "2000-01-01",
      "sex": "not_specified",
      "phone": "+56912345678",
      "address": {
        "street": "Calle de Prueba 123",
        "apartment": "Departamento 501",
        "commune": "Recoleta",
        "province": "Santiago",
        "region": "Metropolitana de Santiago"
      }
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a13"></a>

## A13 · Registrar cliente desde el local

| Aspecto | Contrato |
|---|---|
| Requisito | RF5, RF6, RF10, RF11 |
| Pantalla y acción | P03 · admin.html#clientes: Registrar cliente. |
| Propósito | Registrar cliente desde el local |
| Verbo y ruta | POST /api/v1/admin/clients |
| Sistema custodio | clients |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 201 · JSON |
| Código fuente | [backend/account/clients.js](../../../backend/account/clients.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| body | run | string | Sí | RUN válido con dígito verificador; único. | personal restringido |
| body | name | string | Sí | 3–100 caracteres. | personal |
| body | birthDate | string YYYY-MM-DD | Sí | Fecha válida no futura. | personal |
| body | sex | string enum | Sí | female, male o not_specified. | personal |
| body | email | string | Sí | Correo válido hasta 254 caracteres, único. | personal |
| body | phone | string | Sí | 9 dígitos chilenos, prefijo +56 opcional. | personal |
| body | address | Address | Sí | Dirección completa. | personal restringido |
| body | active | boolean | No | Predeterminado true. El formulario envía explícitamente el estado. No se admite password ni role. | administrativo |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.client | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |
| data.verification | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Crea usuario client y perfil, registra auditoría y encola activate_client en una transacción.
- No recibe contraseña ni permite fijar emailVerified o role.
- El titular confirma correo y establece contraseña en un enlace de una hora y un solo uso.
- queued significa trabajo solicitado; no garantiza que Gmail ya aceptó el correo.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 409 | EMAIL_ALREADY_USED | Correo ya utilizado. |
| 409 | RUN_ALREADY_USED | RUN ya utilizado. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/admin/clients",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "name": "Cliente de Prueba",
    "email": "cliente@example.test",
    "run": "111111111",
    "birthDate": "2000-01-01",
    "sex": "not_specified",
    "phone": "912345678",
    "address": {
      "street": "Calle de Prueba 123",
      "apartment": "Departamento 501",
      "commune": "Recoleta",
      "province": "Santiago",
      "region": "Metropolitana de Santiago"
    },
    "active": true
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
      "active": true,
      "activationStatus": "pending",
      "emailVerified": false,
      "run": "11111111-1",
      "birthDate": "2000-01-01",
      "sex": "not_specified",
      "phone": "+56912345678",
      "address": {
        "street": "Calle de Prueba 123",
        "apartment": "Departamento 501",
        "commune": "Recoleta",
        "province": "Santiago",
        "region": "Metropolitana de Santiago"
      }
    },
    "verification": {
      "deliveryStatus": "queued"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a14"></a>

## A14 · Modificar cliente desde administración

| Aspecto | Contrato |
|---|---|
| Requisito | RF6, RF10, RF12 |
| Pantalla y acción | P03 · admin.html#clientes: Guardar cambios del cliente. |
| Propósito | Modificar cliente desde administración |
| Verbo y ruta | PUT /api/v1/admin/clients/:clientId |
| Sistema custodio | clients |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 200 · JSON |
| Código fuente | [backend/account/clients.js](../../../backend/account/clients.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | clientId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| body | run | string | Sí | RUN válido con dígito verificador; único. | personal restringido |
| body | name | string | Sí | 3–100 caracteres. | personal |
| body | birthDate | string YYYY-MM-DD | Sí | Fecha válida no futura. | personal |
| body | sex | string enum | Sí | female, male o not_specified. | personal |
| body | email | string | Sí | Correo válido hasta 254 caracteres, único. | personal |
| body | phone | string | Sí | 9 dígitos chilenos, prefijo +56 opcional. | personal |
| body | address | Address | Sí | Dirección completa. | personal restringido |
| body | active | boolean | No | Predeterminado true. El formulario envía explícitamente el estado. No se admite password ni role. | administrativo |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.client | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- PUT exige los datos obligatorios del perfil; active es opcional con predeterminado true.
- Cambiar correo revoca sesiones y vuelve la cuenta pendiente, revoca enlaces anteriores y solicita otra activación.
- Deshabilitar revoca sesiones. No permite elevar el rol ni fijar contraseña/verificación.
- Cambiar dirección no reescribe el snapshot de pedidos anteriores.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Cuenta no es cliente o no existe. |
| 409 | CLIENT_PROFILE_MISSING | Perfil incompleto. |
| 409 | EMAIL_ALREADY_USED | Correo duplicado. |
| 409 | RUN_ALREADY_USED | RUN duplicado. |
| 429 | VERIFICATION_COOLDOWN | Cambio de correo demasiado próximo a otra activación. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "PUT",
  "url": "/api/v1/admin/clients/000000000000000000000004",
  "headers": {
    "Accept": "application/json",
    "Cookie": "sid=<cookie-ficticia-gestionada-por-el-navegador>",
    "Content-Type": "application/json",
    "Origin": "http://127.0.0.1:3000",
    "X-CSRF-Token": "<csrf-ficticio-de-la-sesion-actual>"
  },
  "body": {
    "name": "Cliente de Prueba",
    "email": "cliente@example.test",
    "run": "111111111",
    "birthDate": "2000-01-01",
    "sex": "not_specified",
    "phone": "912345678",
    "address": {
      "street": "Calle de Prueba 123",
      "apartment": "Departamento 501",
      "commune": "Recoleta",
      "province": "Santiago",
      "region": "Metropolitana de Santiago"
    },
    "active": true
  }
}
```

### Ejemplo de respuesta

HTTP **200**.

```json
{
  "data": {
    "client": {
      "id": "000000000000000000000004",
      "name": "Cliente de Prueba",
      "email": "cliente@example.test",
      "role": "client",
      "active": true,
      "activationStatus": "pending",
      "emailVerified": false,
      "run": "11111111-1",
      "birthDate": "2000-01-01",
      "sex": "not_specified",
      "phone": "+56912345678",
      "address": {
        "street": "Calle de Prueba 123",
        "apartment": "Departamento 501",
        "commune": "Recoleta",
        "province": "Santiago",
        "region": "Metropolitana de Santiago"
      }
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)
- [systems.test.js](../../../soporte/pruebas/systems.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.

<a id="a15"></a>

## A15 · Solicitar reenvío de activación de cliente

| Aspecto | Contrato |
|---|---|
| Requisito | RF6, RF11 |
| Pantalla y acción | P03 · admin.html#clientes: Reenviar activación. |
| Propósito | Solicitar reenvío de activación de cliente |
| Verbo y ruta | POST /api/v1/admin/clients/:clientId/activation |
| Sistema custodio | clients |
| Acceso y alcance | administrator. Ver alcance y reglas de esta ficha. |
| Clasificación | Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada. |
| Respuestas de éxito | 202 · JSON |
| Código fuente | [backend/account/clients.js](../../../backend/account/clients.js) |

### Entrada

| Ubicación | Campo | Tipo | Obligatorio | Validación | Clasificación |
|---|---|---|---|---|---|
| path | clientId | string | Sí | ObjectId hexadecimal de 24 caracteres. | restringido |
| body | (objeto completo) | object | Sí | Objeto vacío {}. No admite propiedades adicionales. | según la operación |
| cookie | sid | string opaca HttpOnly | Sí | Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador. | credencial de sesión |
| header | Content-Type | string | Sí | application/json en los ejemplos de API. | metadato de transporte |
| header | Origin | origin | Sí | Debe coincidir con APP_ORIGIN. | metadato de transporte |
| header | X-CSRF-Token | string | Sí | CSRF de la sesión actual emitido por S03/S02/A05. | credencial de sesión |

### Salida y reglas

| Campo | Tipo | Alcance |
|---|---|---|
| data.verification | object | Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO. |

- Solo administrator, para cliente activo no verificado.
- Espera mínima de un minuto; revoca enlaces pendientes y registra auditoría.
- No reemplaza la confirmación del titular ni marca el correo como verificado.

### Errores relevantes

| HTTP | Código | Condición |
|---|---|---|
| 404 | RESOURCE_NOT_FOUND | Cliente no disponible. |
| 409 | ACCOUNT_NOT_PENDING | Ya verificado o deshabilitado. |
| 429 | VERIFICATION_COOLDOWN | Espera de un minuto pendiente. |

Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.

### Ejemplo de solicitud

method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.

```json
{
  "method": "POST",
  "url": "/api/v1/admin/clients/000000000000000000000004/activation",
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
      "deliveryStatus": "queued"
    }
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

### Cobertura asociada

- [audit-fixes.test.js](../../../soporte/pruebas/audit-fixes.test.js)

Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.
