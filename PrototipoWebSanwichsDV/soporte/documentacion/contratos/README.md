# Catálogo de las 47 operaciones

> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.

## Secciones

| Sección | Contenido | Operaciones |
|---|---|---|
| [1. Catálogo, productos y sucursales](01-catalogo-productos.md) | S01, S10, S11, C01, C07, S21, S22 | 7 |
| [2. Autenticación, registro y recuperación](02-autenticacion-registro.md) | S02, S03, S04, S05, S12, A05 | 6 |
| [3. Mi cuenta, tarjetas y direcciones](03-cuenta-tarjetas-direcciones.md) | A01, A02, A03, A04, A10 | 5 |
| [4. Verificación del correo electrónico](04-verificacion-correo.md) | A06, A07, A08, A09 | 4 |
| [5. Administración de clientes y equipo](05-clientes-equipo.md) | S15, S16, S17, A11, A12, A13, A14, A15 | 8 |
| [6. Pedidos, pagos y anulación administrativa](06-pedidos-pagos.md) | S06, S07, S08, S13, S18, C02, C11, C04, C06, C09 | 10 |
| [7. Caja, comprobantes y reportes](07-caja-boletas-reportes.md) | S09, S14, C03 | 3 |
| [8. Despacho, cocina y cierre de entrega](08-despacho.md) | S19, S20, C08, C10 | 4 |

[Modelos compartidos](modelos.md) · [Catálogo estructurado JSON](catalogo-operaciones.json) · [Matriz de pruebas](trazabilidad.md) · [Guía del sistema](../sistema-actual.md)

## Alcance y convenciones

Se documentan S01–S22, A01–A15 y C01/C02/C03/C04/C06/C07/C08/C09/C10/C11: **47 operaciones**. C05 no existe en el registro actual y no se inventa para completar la numeración. Las cinco Queries GraphQL y tres métodos gRPC se describen en el [anexo de integración](integraciones.md); no se suman a estas 47 rutas.

| ID de pantalla en estas fichas | Archivo / consumidor |
|---|---|
| P01 | frontend/publico/Pedir.html; URL /Pedir.html: menú, acceso y cuenta. |
| P02 | frontend/cliente/checkout.html; URL /checkout.html: identificación, entrega, cotización, pedido y pago. |
| P03 | frontend/administracion/admin.html; URL /admin.html: administración y despacho según rol. |
| P04 | frontend/caja/caja.html; URL /caja.html: entorno del cajero. |
| T01/T02 | Consumidores técnicos de correo/pago; no son pantallas del navegador. |

- Base de la API del navegador: `/api/v1`. Las rutas técnicas S12/S13 solo se ejecutan en la red privada y se rechazan en el edge, aunque compartan el prefijo de contrato.
- Visitante no significa ausencia de cookie: S03 emite una sesión anónima y un CSRF para los formularios.
- El navegador gestiona `Cookie`/`Set-Cookie` HttpOnly. Las cabeceras Cookie de los ejemplos describen el protocolo; no se deben fijar manualmente desde JavaScript del frontend.
- Consultas GET sin cuerpo; POST/PUT y las mutaciones DELETE de estos contratos usan JSON. PUT envía todos los campos exigidos por su modelo editable.
- Mutaciones de navegador: Origin igual a APP_ORIGIN y X-CSRF-Token de la sesión actual. S07/S08/S14 requieren además Idempotency-Key UUID v4.
- Red privada: mTLS 1.3, JWT técnico de alcance limitado y controles del servicio; las operaciones técnicas añaden el propósito configurado. El gateway descarta identidades internas aportadas por el navegador.
- Las credenciales, contraseñas, RUN, correos, domicilios y referencias de verificación no se copian a logs ni ejemplos reales. Todos los valores aquí son ficticios. `example.test` no sirve para recibir correos reales.
- Los ID de ejemplo son sintácticamente válidos, pero no prueban existencia en MongoDB. Para una prueba funcional se usan los ID y tokens emitidos por el sistema en una base de prueba.
- El `requestId` UUID de correlación no es `verification.requestId`, que es un handle confidencial de 64 caracteres hexadecimales.
- Las filas describen la implementación actual y decisiones del proyecto; conservar anulación administrativa no certifica cumplimiento literal de una pantalla de solicitud del cliente.

## Envoltura JSON

```json
{
  "data": {
    "ejemplo": "Representación autorizada"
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

`meta` solo aparece en operaciones paginadas; no siempre está presente. La respuesta HTTP y los datos se describen separadamente en cada ficha. `queued` o HTTP 202 no significan que una integración externa terminó. C08 utiliza SSE y es la excepción a esta envoltura.

## Errores comunes

| HTTP | Situación |
|---|---|
| 400 | Query, path, UUID de cabecera o JSON inválido. |
| 401 | Sin autenticación válida o credencial técnica no válida. |
| 403 | Rol, origen, CSRF o ruta técnica no permitidos. |
| 405 | Verbo no admitido para la ruta. |
| 413 | Cuerpo o imagen supera el tamaño permitido. |
| 415 | Tipo de contenido no admitido. |
| 422 | Campos del cuerpo o reglas de entrada no válidos. |
| 429 | Límite de solicitudes o cuota de la operación. |
| 502 | Respuesta inválida o fallo de proveedor. |
| 503 | Dependencia, integración o base no disponible; algunos casos incluyen Retry-After. |
| 504 | Tiempo de espera agotado. |

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Revisa los datos de la solicitud.",
    "fields": [
      {
        "field": "body.name",
        "code": "INVALID_FORMAT",
        "message": "El nombre debe tener entre 3 y 100 caracteres."
      }
    ]
  },
  "requestId": "a22f86ca-fbaf-45f2-83e6-b53326ab284a"
}
```

## Matriz completa

| ID | Requisito | Pantalla/acción | Método y ruta | Sistema | Acceso/condición |
|---|---|---|---|---|---|
| S01 | RF1, RF7 | P01 · Pedir.html: cargar y filtrar el menú; P03 · admin.html: consultar catálogo administrativo. | GET /api/v1/products | inventory | Público; scope=admin requiere administrator/owner. |
| S10 | RF7, RF10 | P03 · admin.html: formulario Agregar producto. | POST /api/v1/products | inventory | administrator. Ver alcance y reglas de esta ficha. |
| S11 | RF7, RF10 | P03 · admin.html: editar producto, visibilidad o disponibilidad. | PUT /api/v1/products/:productId | inventory | administrator. Ver alcance y reglas de esta ficha. |
| C01 | RF1, RF7, Regla de cobertura | P01/P02 · Pedir.html y checkout.html: promociones y lista de sucursales. | GET /api/v1/catalog-context | inventory | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| C07 | RF1, M8 agregación | P02/GraphQL · recuperar imágenes y detalles públicos de productos de un pedido. | GET /api/v1/products/lookup | inventory | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| S02 | RF12 | P01/P02/P03/P04 · formularios Iniciar sesión. | POST /api/v1/session | clients | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| S03 | RF12 | Todas las pantallas con acceso: consultar identidad antes de operar. | GET /api/v1/session | clients | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| S04 | RF5, RF6, RF11 | P01/P02 · Crear cuenta. | POST /api/v1/clients | clients | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| S05 | RF12 | P01/P02 · Olvidaste tu contraseña. | POST /api/v1/password-recovery-requests | clients | Visitante o client habilitado. |
| S12 | RF11 | T01 · integración del sistema clients; no es formulario público. | POST /api/v1/internal/email-validations | clients | Solo red privada: identidad clients, propósito email. |
| A05 | RF12, Ampliación Mi cuenta | P01/P03/P04 · Cerrar sesión. | DELETE /api/v1/session | clients | Público de red; identidad opcional. Las mutaciones exigen CSRF. |
| A01 | RF5, RF10, Ampliación Mi cuenta | P01/P02 · Mi cuenta: guardar nombre y dirección. | PUT /api/v1/me/profile | clients | client, administrator, owner, cashier, dispatch. Ver alcance y reglas de esta ficha. |
| A02 | Ampliación tarjetas | P01/P02 · Mi cuenta: Mis tarjetas. | GET /api/v1/me/payment-methods | clients | client. Ver alcance y reglas de esta ficha. |
| A03 | Ampliación tarjetas | P01/P02 · Mi cuenta: Añadir tarjeta. | POST /api/v1/me/payment-method-enrollments | clients | client. Ver alcance y reglas de esta ficha. |
| A04 | Ampliación tarjetas | P01/P02 · Mi cuenta: confirmar eliminación de tarjeta. | DELETE /api/v1/me/payment-methods/:cardId | clients | client. Ver alcance y reglas de esta ficha. |
| A10 | RF5, Regla de cobertura | P01/P02 · perfil y checkout: Validar dirección. | POST /api/v1/address-validations | clients | client. Ver alcance y reglas de esta ficha. |
| A06 | RF5, RF11 | P01/P02 · cuenta pendiente: solicitar otro proceso de verificación. | POST /api/v1/email-verification-requests | clients | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| A07 | RF5, RF11 | P01/P02 · formulario de código recibido por correo. | POST /api/v1/email-verification-requests/:requestId/confirmation | clients | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| A08 | RF5, RF11 | P01/P02 · Reenviar código. | POST /api/v1/email-verification-requests/:requestId/resend | clients | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| A09 | RF5, RF11 | P01/P02 · refrescar estado del envío/código. | GET /api/v1/email-verification-requests/:requestId | clients | Sin cuenta habilitada iniciada; admite sesión anónima con CSRF. |
| S15 | RF10, RF12 | P03 · admin.html: directorio del equipo. | GET /api/v1/users | clients | administrator. Ver alcance y reglas de esta ficha. |
| S16 | RF10, RF12 | P03 · admin.html: Crear usuario. | POST /api/v1/users | clients | administrator. Ver alcance y reglas de esta ficha. |
| S17 | RF10, RF12 | P03 · admin.html: editar usuario, perfil o acceso. | PUT /api/v1/users/:userId | clients | administrator. Ver alcance y reglas de esta ficha. |
| A11 | RF6, RF10 | P03 · admin.html#clientes: buscar clientes. | GET /api/v1/admin/clients | clients | administrator. Ver alcance y reglas de esta ficha. |
| A12 | RF6, RF10 | P03 · admin.html#clientes: Editar cliente. | GET /api/v1/admin/clients/:clientId | clients | administrator. Ver alcance y reglas de esta ficha. |
| A13 | RF5, RF6, RF10, RF11 | P03 · admin.html#clientes: Registrar cliente. | POST /api/v1/admin/clients | clients | administrator. Ver alcance y reglas de esta ficha. |
| A14 | RF6, RF10, RF12 | P03 · admin.html#clientes: Guardar cambios del cliente. | PUT /api/v1/admin/clients/:clientId | clients | administrator. Ver alcance y reglas de esta ficha. |
| A15 | RF6, RF11 | P03 · admin.html#clientes: Reenviar activación. | POST /api/v1/admin/clients/:clientId/activation | clients | administrator. Ver alcance y reglas de esta ficha. |
| S06 | RF1, RF2, RF4, Regla de cobertura | P02 · checkout.html: Consultar total. | POST /api/v1/order-quotes | orders | client. Ver alcance y reglas de esta ficha. |
| S07 | RF1, RF2, RF4 | P02 · checkout.html: Confirmar pedido. | POST /api/v1/orders | orders | client. Ver alcance y reglas de esta ficha. |
| S08 | RF2, RF4 | P02 · checkout.html: Continuar a Webpay. | POST /api/v1/payments | payments | client. Ver alcance y reglas de esta ficha. |
| S13 | RF2, RF4, RF8 | T02 · retorno/reconciliación de payments; sin botón público de aprobación. | POST /api/v1/payments/:paymentId/confirmation | payments | Solo red privada: identidad payments, propósito payment. |
| S18 | RF3, RF10 | P02 · perfil del cliente: anular pedido propio; P03 · admin.html: anular pedido y registrar motivo. | PUT /api/v1/orders/:orderId/cancellation | orders | administrator, client. Ver alcance y reglas de esta ficha. |
| C02 | RF1, RF4, M8 agregación | P02 · seguimiento/recuperación del pedido propio. | GET /api/v1/me/orders/:orderId | orders | client. Solo propietario. |
| C11 | RF3, RF4 | P02 · perfil del cliente: pedidos recientes, código y acceso al detalle. | GET /api/v1/me/orders | orders | client. Ver alcance y reglas de esta ficha. |
| C04 | RF1, RF13, M8 agregación | P02/P03 · consumidor GraphQL orderSummary y kitchenQueue. | GET /api/v1/screen/orders/:orderId | orders | client, administrator, dispatch. Ver alcance y reglas de esta ficha. |
| C06 | RF2, RF4, M8 agregación | P02/P03 · GraphQL: estado resumido del pago. | GET /api/v1/screen/orders/:orderId/payment | payments | client, administrator, dispatch. Ver alcance y reglas de esta ficha. |
| C09 | RF3, RF9 | P03 · admin.html: Ver motivo de compra anulada. | GET /api/v1/orders/:orderId/cancellation | orders | administrator, owner. Ver alcance y reglas de esta ficha. |
| S09 | RF9 | P03 · admin.html: resumen, gráficos y comprobantes por período. | GET /api/v1/sales-reports | reporting | administrator, owner. Ver alcance y reglas de esta ficha. |
| S14 | RF8 | P04 · caja.html: Solicitar boleta; integración automática de billing. | POST /api/v1/sales/:saleId/receipt | billing | cashier sobre venta propia; alternativa privada billing con propósito receipt. |
| C03 | RF4, RF8 | P04 · caja.html: ventas, pagos y comprobantes del día. | GET /api/v1/me/cash-register | payments | cashier. Ver alcance y reglas de esta ficha. |
| S19 | RF2, RF13 | P03 · admin.html#despacho: listar pedidos pagados. | GET /api/v1/dispatch-orders | dispatch | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| S20 | RF2, RF13 | P03 · admin.html#despacho: Obtener orden / Imprimir. | GET /api/v1/orders/:orderId/dispatch-note | dispatch | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| S21 | RF1, RF7 | P03 · admin.html: disponibilidad y stock por sucursal. | GET /api/v1/inventory | inventory | administrator. Ver alcance y reglas de esta ficha. |
| S22 | RF7, RF10 | P03 · admin.html: botones +/- para ajustar unidades disponibles. | POST /api/v1/inventory/adjustments | inventory | administrator. Ver alcance y reglas de esta ficha. |
| C08 | RF13, M9 streaming | P03 · admin.html: actualizaciones de cocina mediante EventSource. | GET /api/v1/kitchen-events | graphql | administrator, dispatch. Ver alcance y reglas de esta ficha. |
| C10 | RF13, M7 retención | P03 · admin.html#despacho: Confirmar entrega / Confirmar retiro. | PUT /api/v1/orders/:orderId/delivery-completion | orders | administrator, dispatch. Ver alcance y reglas de esta ficha. |

## Verificación de esta documentación

`npm run docs:contracts` comprueba cobertura exacta, IDs únicos, parámetros de ruta y existencia de fuentes/pruebas enlazadas. Valida cuerpos de ejemplo con los esquemas disponibles del código y consultas con los filtros exportados; no consulta proveedores ni ejecuta compras. La evidencia funcional se ejecuta separadamente con `npm test`.
