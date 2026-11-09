# Backend de SandwichDV

SandwichDV es una tienda de sándwiches, wraps y bebidas que permite comprar con retiro en sucursal o entrega a domicilio. Su backend administra las cuentas, el catálogo, los pedidos, los pagos y las tareas del restaurante. Utiliza JavaScript, Node.js, Express y MongoDB.

Puede consultarse mediante la API sin utilizar las pantallas del frontend. Las pantallas incluidas permiten demostrar las operaciones de forma visual. La instalación se realiza desde la raíz del proyecto, donde están `package.json`, los scripts y la configuración. Este README sirve como guía de uso; la explicación detallada de las decisiones y del desarrollo se encuentra en el informe de la entrega.

## Arquitectura

Las solicitudes llegan al gateway, la entrada común que revisa sesión, permisos y datos recibidos. Después se envían a los servicios de clientes, inventario, pedidos, pagos, despacho, boletas o reportes. Estos funcionan en procesos separados, vuelven a comprobar los permisos y se comunican usando certificados y credenciales internas.

REST permite consultar y modificar datos. GraphQL reúne información de varios servicios, como un pedido con sus productos y su pago. gRPC se utiliza internamente para inventario y eventos de cocina; el navegador recibe esos eventos mediante una conexión compatible con la web.

## Organización y almacenamiento

En `services/` están las operaciones agrupadas por acceso; `access/` define permisos y registra cambios; `domain/` reúne las reglas del negocio. `gateway/` organiza la entrada y las consultas combinadas. `systems/` coordina procesos, almacenamiento y tareas en segundo plano. Las demás carpetas separan cuentas, proveedores, protección de datos, caja, boletas y reportes.

MongoDB utiliza una base compartida con colecciones asignadas a cada servicio. Un coordinador administra el almacenamiento y las transacciones, que guardan juntos los cambios relacionados. Los reportes usan resúmenes actualizados mediante eventos y pueden mostrar un pequeño retraso. No se utilizan bases físicas independientes por servicio ni infraestructura de nube.

## Funcionamiento y accesos

El funcionamiento principal sigue este recorrido:

1. El visitante consulta los productos y agrega los que quiere al carrito.
2. Para comprar, se registra, verifica su correo e inicia sesión como cliente.
3. Elige retiro o delivery y una sucursal. El servidor revisa precios, promociones, disponibilidad y cobertura antes de entregar el total.
4. El cliente confirma el pedido y continúa al ambiente de pruebas de Webpay.
5. Cuando el backend comprueba que el pago fue aprobado, registra la venta y avisa a despacho, boletas y reportes.
6. Se genera el comprobante de prueba y el equipo puede preparar el pedido y registrar su entrega. Los correos se envían en segundo plano si están habilitados.

Si falla la conexión al preparar un pago, el sistema conserva el pedido para reintentar. Si el resultado de un cobro no está claro, consulta su estado antes de permitir otro intento. Las solicitudes repetidas se reconocen mediante una clave para evitar crear la misma operación más de una vez.

Cada cuenta tiene funciones diferentes:

| Rol | Acciones principales |
|---|---|
| Cliente | Comprar, consultar sus pedidos y modificar su perfil y dirección. |
| Administrador | Mantener productos, gestionar clientes y personal, consultar ventas y atender despacho. |
| Dueño | Consultar el catálogo administrativo y los reportes de ventas. |
| Cajero virtual | Consultar las ventas y los pagos de su caja y solicitar sus comprobantes. |
| Despacho | Consultar pedidos pagados, preparar comandas y registrar la entrega o el retiro. |

Los permisos se comprueban en el servidor, aunque se intente llamar directamente a la API. Las contraseñas se guardan como hashes, los campos personales privados se cifran y las sesiones usan cookies firmadas con protección para formularios. El sistema todavía no cuenta con segundo factor: una cookie de sesión válida robada puede permitir suplantar la cuenta hasta que venza o sea revocada.

## Instalación y datos de prueba

Abre PowerShell y entra en la carpeta que contiene `package.json`. Por ejemplo, si guardaste el proyecto en `C:\Proyectos`, utiliza el siguiente comando, reemplazando la ruta por la tuya:

```powershell
Set-Location "C:\Proyectos\PrototipoWebSanwichsDV"
```

Se necesita Node.js compatible con `package.json` y MongoDB Server instalado. Compass permite revisar los datos, pero no reemplaza al servidor. Si `mongod.exe` está en una ruta distinta de la predeterminada en `scripts/mongodb-local.js`, define `MONGOD_PATH` en la terminal antes de iniciar MongoDB.

Desde esa carpeta, prepara una instalación nueva ejecutando los siguientes comandos en PowerShell, uno por uno y esperando a que termine cada uno:

```powershell
npm ci
npm run mongodb:start
npm run db:seed
npm run account:provision
npm start
```

`npm ci` instala las dependencias. `mongodb:start` levanta la instancia local con soporte para transacciones y prepara `.env` con claves locales si todavía no existe. Si ya hay un `.env`, lo conserva y se debe comprobar que apunte a la base prevista.

`db:seed` crea la base y las colecciones necesarias al guardar los datos iniciales: productos, tres sucursales y una promoción. El catálogo está incluido en [catalogo-inicial.json](../scripts/data/catalogo-inicial.json); no hay que descargar una copia de la base ni importar un archivo desde Compass. La base se llama `sandwichdv` de forma predeterminada. Repetir la carga incorpora los datos que falten sin sobrescribir los registros ya existentes.

`account:provision` prepara un administrador local, un cajero y su caja. Solicita las contraseñas en la terminal y conserva las cuentas que ya existen. Este paso es necesario cuando la instalación todavía no tiene personal y una caja para las ventas de prueba. Los clientes se registran por separado; la carga inicial no incluye pedidos, pagos ni un historial de ventas.

Finalmente, `npm start` inicia los servicios. La entrada usa el puerto 3000 y MongoDB el 27018. `npm run services:status` comprueba su estado y `npm stop` detiene los servicios sin apagar MongoDB. Para los siguientes arranques basta con comprobar MongoDB y ejecutar `npm start`; no es necesario cargar nuevamente los datos ni crear otra vez las cuentas. Reinicia después de modificar el código del servidor.

### Integraciones para la demostración

La instalación inicial prepara la base local, pero no configura las cuentas de los proveedores. Para habilitar los códigos de correo y la validación de direcciones, ejecuta desde PowerShell:

```powershell
npm run email:configure
npm run email:check
npm run geocoding:configure
npm run geocoding:status
```

La configuración de Gmail solicita un correo dedicado y su contraseña de aplicación. Geoapify solicita la clave del proyecto. Estas herramientas guardan los datos en `.env`; no deben copiarse al README ni subirse a Git. La comprobación de Gmail no envía mensajes y la de Geoapify solo revisa la configuración local.

Para probar pagos y emitir comprobantes locales, comprueba estas opciones en `.env`:

```dotenv
PAYMENT_PROVIDER=webpay_integration
RECEIPT_PROVIDER=local_test
```

Si también quieres enviar los comprobantes mediante el correo configurado, habilita `RECEIPT_EMAIL_DELIVERY_ENABLED=true`. Esto permite enviar correos reales, aunque el documento sea de prueba. Después de configurar las integraciones, inicia el sistema con `npm start`; si ya estaba ejecutándose, utiliza `npm stop` y luego `npm start`.

## Cuentas de acceso local

El comando `npm run account:provision` crea las siguientes cuentas de prueba si todavía no existen:

| Cuenta | Correo de acceso | Contraseña |
|---|---|---|
| Administrador | `administrator@sandwichdv.local` | La definida en la terminal para Administrador local. |
| Cajero virtual | `cashier@sandwichdv.local` | La definida en la terminal para Cajero virtual local. |

Las contraseñas no son fijas ni se guardan en texto legible. Repetir la preparación conserva las cuentas existentes y sus contraseñas. Si necesitas establecer una nueva para estas cuentas locales de prueba, ejecuta en PowerShell, desde la raíz del proyecto y con MongoDB iniciado:

```powershell
npm run account:password -- --email administrator@sandwichdv.local
npm run account:password -- --email cashier@sandwichdv.local
```

Cada comando solicita y confirma la nueva contraseña, de entre 8 y 128 caracteres, y cierra las sesiones anteriores de esa cuenta. Solo funciona en desarrollo para cuentas marcadas como cuentas locales de prueba.

Para acceder desde el prototipo, abre `http://127.0.0.1:3000/Pedir.html`, entra en Mi cuenta e inicia sesión. El administrador dispone de Abrir administración y el cajero de Abrir mi caja. Para probar una compra utiliza una cuenta de cliente activa y con el correo verificado; las cuentas del equipo tienen funciones operativas.

### Cliente de prueba

Para probar el carrito, los pedidos y los pagos con Webpay, se utiliza la siguiente cuenta de cliente:

| Cuenta | Correo de acceso | Contraseña |
|---|---|---|
| Cliente de prueba | `benjabravolopez@gmail.com` | `Prueba123!` |

Esta cuenta se registra mediante el flujo de clientes y debe tener el correo verificado para comprar. No se crea con `account:provision` ni con la carga inicial de datos.

## Pagos de prueba con Webpay

El sistema utiliza Webpay Plus de integración, con `PAYMENT_PROVIDER=webpay_integration` en `.env`. Las credenciales públicas del comercio de pruebas están incluidas en la integración del backend. Estas operaciones no mueven dinero real y deben realizarse con las tarjetas ficticias siguientes:

| Tarjeta | Número | CVV | Resultado esperado |
|---|---|---|---|
| Visa crédito | `4051885600446623` | `123` | Pago aprobado. |
| Mastercard crédito | `5186059559590568` | `123` | Pago rechazado. |
| Redcompra débito | `4051884239937763` | — | Pago aprobado en el flujo de débito. |

Para crédito utiliza una fecha de vencimiento futura, por ejemplo `12/2030`. Cuando aparezca el formulario de autenticación del banco simulado, utiliza:

| Campo | Dato de prueba |
|---|---|
| RUT | `11.111.111-1` |
| Clave bancaria | `123` |

Estos datos corresponden al simulador de Webpay; no son las credenciales de una cuenta de SandwichDV. Fuente: [tarjetas y autenticación del ambiente de integración de Transbank](https://github.com/TransbankDevelopers/transbank-developers-docs/blob/master/documentacion/como_empezar/README.md#tarjetas-de-prueba).

Para realizar la prueba:

1. Inicia sesión con un cliente verificado y agrega productos al carrito.
2. Continúa al checkout y selecciona una sucursal. Puedes usar retiro para probar el pago sin depender de la cobertura de delivery.
3. Confirma el pedido y continúa a Webpay. En el formulario intermedio, selecciona Abrir Webpay de prueba.
4. Introduce la tarjeta ficticia y completa la autenticación bancaria con los datos anteriores.
5. Al volver a SandwichDV, comprueba el resultado del pago y consulta la venta desde la cuenta del cajero. Un pago rechazado o pendiente no habilita la preparación ni una venta confirmada.

La aprobación se comprueba desde el backend con el proveedor; cerrar la ventana o recibir un enlace de pago no equivale a pagar. Para repetir una prueba fallida, vuelve al pedido y utiliza su opción de reintento; evita reutilizar una pestaña o un enlace antiguo de Webpay.

## Demostración visual del funcionamiento

Las capturas acompañan la guía para mostrar cómo se utilizan las operaciones del backend desde la aplicación y la terminal. La revisión de la arquitectura, las decisiones y los resultados completos se mantiene en el informe.

Las imágenes se guardan en `backend/capturas/`. La secuencia muestra el inicio de la aplicación, el acceso de un cliente y la edición de un producto que después aparece en la tienda y en el carrito.

### Inicio de la aplicación

Se ejecuta `npm start` desde la raíz del proyecto. Al completar el inicio, la terminal muestra el enlace local para abrir la tienda.

![Inicio de SandwichDV desde PowerShell y enlace de acceso a la tienda](capturas/01-servicios.png)

### Registro y verificación de correo

Después del registro, la aplicación solicita un código de seis dígitos. La pantalla informa que el servidor de correo aceptó el envío y permite consultar su estado o pedir otro código después de la espera indicada.

![Formulario para ingresar el código de verificación del correo](capturas/02a-solicitud-codigo.png)

El cliente recibe un mensaje de SandwichDV con el código y las instrucciones para utilizarlo. El código tiene una duración de diez minutos y solo puede usarse una vez.

![Correo recibido con el código de verificación de SandwichDV](capturas/02b-correo-codigo.png)

Al completar la verificación e iniciar sesión, el cliente puede abrir su perfil. Desde este apartado consulta sus datos, modifica su nombre y dirección y accede a las opciones de tarjetas de prueba.

![Perfil de la cuenta de cliente después del registro y el inicio de sesión](capturas/02c-cuenta-creada.png)

### Edición de un producto

El administrador utiliza el formulario para editar el nombre, descripción, precio, imagen y etiquetas del producto. La vista previa permite revisar su presentación antes de guardar. En este ejemplo se muestra el producto Wrap de carne picante con un precio de $8.990.

![Edición del Wrap de carne picante y su vista previa en administración](capturas/03-producto-administracion.png)

### Producto publicado y resumen del carrito

La página Pedir muestra el mismo producto con su imagen, descripción, etiquetas y precio. Esta pantalla utiliza el catálogo consultado al backend.

![Wrap de carne picante publicado en el catálogo con un precio de 8990 pesos](capturas/04-producto-tienda.png)

El resumen de compra incluye dos unidades del producto editado, junto con los demás artículos del carrito. En esta captura se muestran seis unidades en total y un importe de $33.430. Todavía falta consultar el total en el servidor y confirmar el pedido antes de continuar al pago.

![Resumen del carrito con seis unidades y el botón Consultar total](capturas/04b-resumen-carrito.png)

### Pago de prueba con Webpay

Después de consultar el total y confirmar el pedido, el cliente continúa a Webpay. La pasarela muestra un monto de $33.430 y permite seleccionar el pago con tarjeta.

![Selección del medio de pago en Webpay por un monto de 33430 pesos](capturas/05a-webpay-medio-pago.png)

Se utiliza una tarjeta ficticia del ambiente de integración. El formulario del banco simulado solicita el RUT y la clave de prueba para completar la autenticación.

![Autenticación bancaria simulada de Transbank con los datos de prueba](capturas/05b-webpay-autenticacion.png)

Al regresar a SandwichDV, la aplicación informa que Webpay confirmó el pago de prueba. El resultado se comprueba desde el backend con el proveedor. La pantalla recuerda que este ambiente no realiza cobros reales.

![Confirmación del pago de prueba al regresar a SandwichDV](capturas/05-pago-confirmado.png)

### Venta registrada en caja

El cajero consulta los movimientos de su caja. La captura muestra una venta aprobada por $33.430, una boleta emitida y ninguna pendiente. También aparece el estado de correo enviado y el botón para abrir el comprobante.

![Panel de caja con la venta aprobada, el comprobante emitido y el correo enviado](capturas/06-venta-caja.png)

### Comprobante de la compra

Al seleccionar Ver boleta, se abre el comprobante generado para la venta. Incluye el número de pedido, los productos, sus cantidades y el total de $33.430. El documento indica que es de prueba y no tiene validez tributaria; también permite imprimirlo o guardarlo como PDF.

![Comprobante de prueba con los productos del pedido y su total de 33430 pesos](capturas/07-comprobante.png)

### Orden de despacho

El equipo autorizado abre la comanda del mismo pedido. En ella se muestran el pago confirmado, las cantidades que deben prepararse y la modalidad de retiro en el local de Providencia. La opción Imprimir orden permite obtener una copia para la preparación. Esta captura muestra la consulta de la comanda antes de registrar la entrega.

![Orden de despacho del pedido pagado con retiro en Providencia](capturas/08-despacho.png)

La venta de caja, el comprobante y la comanda muestran el mismo número de pedido, lo que permite seguir la compra entre las distintas pantallas.

## Configuración y limitaciones

El alcance del proyecto usa disponibilidad del producto, sin mostrar ni administrar cuántas unidades quedan por sucursal. La carga inicial no incluye cantidades y no se considera un inventario físico de los tres locales. El soporte de reservas y cantidades configuradas se conserva en el código, pero no demuestra existencias cuando no hay registros de inventario; no es necesario configurarlos para esta entrega.

Gmail requiere configurar la cuenta y su contraseña de aplicación para enviar correos. Geoapify requiere una clave y tiene un límite de consultas. La cobertura de delivery compara coordenadas dentro de un radio máximo de tres kilómetros; no calcula recorridos por calles ni tiempos de viaje. Webpay y las tarjetas utilizan el ambiente de integración de Transbank. Los comprobantes generados localmente son de prueba y no tienen validez tributaria.

La recuperación automática de la preparación del pago está implementada para Webpay de integración. Usar otro proveedor requiere revisar su comportamiento y adaptar la conexión. Un pago cuyo resultado no se pudo comprobar puede requerir revisión manual. Anular o vencer un pedido no realiza un reembolso bancario.

El entorno está pensado para desarrollo local. Publicarlo requiere HTTPS y revisar credenciales, certificados y respaldos. `.env` y `.local/` son privados y se excluyen de Git. `.local/` contiene MongoDB y claves de cifrado; no debe borrarse como una carpeta de pruebas.

## Pruebas y documentación

Las pruebas están en `soporte/` y se ejecutan con `npm test`, usando bases temporales y proveedores simulados. Algunas necesitan el frontend. Las mediciones locales no garantizan capacidad en producción.

El informe de la entrega contiene la explicación detallada de la arquitectura, las decisiones, las pruebas y las limitaciones. Los documentos explicativos que se entregan por separado no son necesarios para iniciar la aplicación.
