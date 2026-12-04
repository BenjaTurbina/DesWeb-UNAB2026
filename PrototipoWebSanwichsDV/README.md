# SandwichDV

SandwichDV es una aplicación web para la venta de sándwiches, wraps y bebidas. Permite revisar el menú, seleccionar productos y realizar pedidos con retiro en sucursal o entrega a domicilio.

El proyecto comenzó como una interfaz responsiva y se amplió con un backend y una base de datos. Actualmente incorpora cuentas de usuario, pagos de prueba y herramientas para administrar el restaurante.

## Características de la página

- **Diseño responsivo:** navegación y contenido adaptados a dispositivos móviles y computadores.
- **Catálogo dinámico:** productos, precios e imágenes obtenidos desde MongoDB. Los cambios de administración se reflejan en la tienda.
- **Filtros del menú:** búsqueda por tipo de pan, proteína, estilo e ingredientes.
- **Carrito de compras:** panel lateral para agregar, quitar y cambiar cantidades, con total e indicador de productos sincronizados con las tarjetas del menú.
- **Promociones:** carrusel con acceso directo para agregar la oferta al carrito.
- **Cuenta del cliente:** registro, verificación por correo, inicio y cierre de sesión, recuperación de contraseña y edición del nombre y la dirección.
- **Pedidos y entrega:** selección de sucursal, retiro o delivery, validación de direcciones y cobertura de tres kilómetros alrededor del local.
- **Pagos y tarjetas:** integración de prueba con Webpay y opciones para guardar o eliminar tarjetas de prueba mediante Transbank.
- **Información del restaurante:** páginas de Nosotros y Sucursales, junto con el logo y favicon del sitio.

## Gestión del restaurante

El administrador puede mantener productos, usuarios del equipo y clientes. El cajero dispone de un panel para consultar las ventas de su caja, revisar pagos y solicitar comprobantes. Despacho consulta los pedidos pagados, imprime las órdenes y registra la entrega o el retiro. El dueño puede revisar el catálogo y los reportes de ventas.

Los comprobantes se generan automáticamente después de registrar la venta y su envío por correo se procesa en segundo plano. Los permisos de cada cuenta se comprueban en el backend.

## Tecnologías utilizadas

| Tecnología | Uso en el proyecto |
|---|---|
| HTML5 y CSS3 | Estructura de las páginas, estilos y adaptación visual. |
| Bootstrap 5 | Grillas, navegación responsiva, carrusel, ventanas y paneles laterales. |
| JavaScript | Filtros, carrito, formularios y comunicación con el backend. |
| Node.js y Express | Ejecución del servidor y lógica de la aplicación. |
| MongoDB | Almacenamiento de cuentas, productos, pedidos, pagos y comprobantes. |
| REST, GraphQL y gRPC | APIs de la aplicación y comunicación entre las partes del backend. |
| Nodemailer y Gmail | Envío de códigos de verificación, recuperación de cuenta y comprobantes. |
| Geoapify | Validación de direcciones y obtención de coordenadas para comprobar la cobertura. |
| Webpay Plus y Oneclick | Pagos e inscripción de tarjetas en el ambiente de integración de Transbank. |

## Organización del proyecto

| Carpeta | Contenido |
|---|---|
| `frontend/` | Tienda, cuenta, checkout, administración, caja, estilos e imágenes. |
| `backend/` | Reglas del negocio, permisos, datos e integraciones. |
| `scripts/` | Preparación de la base de datos, configuración y ejecución. |
| `soporte/` | Pruebas, documentación y herramientas de revisión. |

## Ejecutar el proyecto

Se necesita Node.js compatible con las versiones indicadas en `package.json` y MongoDB Server. En una instalación nueva, ejecuta estos comandos desde PowerShell, dentro de la carpeta que contiene `package.json`:

```powershell
npm ci
npm run mongodb:start
npm run db:seed
npm run account:provision
```

La carga inicial incorpora productos, sucursales y una promoción. La preparación de cuentas solicita las contraseñas del administrador y del cajero. Los clientes se registran desde la página.

Para configurar Gmail y Geoapify antes de iniciar el servidor:

```powershell
npm run email:configure
npm run geocoding:configure
```

Inicia la aplicación con:

```powershell
npm start
```

Abre [la tienda](http://127.0.0.1:3000/Pedir.html). El acceso al panel de administración o caja aparece en Mi cuenta según el rol del usuario.

En los siguientes arranques basta con tener MongoDB disponible y ejecutar `npm start`. `npm run services:status` permite revisar el estado del sistema y `npm stop` detiene la aplicación conservando la base de datos. Las pruebas automatizadas se ejecutan con `npm test`.

## Alcance del proyecto

La aplicación está preparada para demostración local. Los pagos y tarjetas utilizan el ambiente de pruebas de Transbank, y los comprobantes no tienen validez tributaria. El administrador configura las unidades disponibles por producto y sucursal desde el panel; los pedidos reservan esas unidades y las anulaciones o vencimientos liberan las reservas. La cobertura de delivery compara coordenadas dentro del radio del local.

La [guía del backend](./backend/README.md) detalla la arquitectura, las cuentas de prueba, la configuración y las consideraciones de ejecución. La [guía de funciones](./soporte/documentacion/guia-operativa.md) reúne la documentación complementaria del proyecto.
