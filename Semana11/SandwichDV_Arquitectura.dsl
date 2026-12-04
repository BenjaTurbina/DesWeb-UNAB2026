workspace "SandwichDV" "Arquitectura del backend de SandwichDV" {

    !identifiers hierarchical

    model {
        cliente = person "Cliente" "Compra sandwiches, wraps y bebidas con retiro en sucursal o delivery."

        administrador = person "Administrador" "Mantiene productos, clientes y personal; atiende despacho."

        propietario = person "Propietario" "Consulta el catalogo administrativo y los reportes de ventas."

        cajero = person "Cajero virtual" "Consulta las ventas y pagos de su caja y solicita comprobantes."

        despacho = person "Equipo de despacho" "Prepara comandas y registra la entrega o el retiro de los pedidos."

        webpay = softwareSystem "Transbank Webpay Plus" "Pasarela de pagos del ambiente de integracion." "External"

        oneclick = softwareSystem "Transbank Oneclick" "Inscripcion de tarjetas de prueba." "External"

        gmail = softwareSystem "Gmail SMTP" "Envio de codigos de verificacion, recuperacion y comprobantes." "External"

        geoapify = softwareSystem "Geoapify" "Validacion de direcciones y coordenadas para la cobertura de delivery." "External"

        sistema = softwareSystem "SandwichDV" "Tienda de sandwiches, wraps y bebidas con backend dividido en sistemas independientes." {

            web = container "Frontend Web" "Tienda, checkout, cuenta, administracion y caja. Lo sirve la entrada publica." "HTML5 + CSS3 + Bootstrap 5 + JavaScript"

            entry = container "API Gateway de Entrada" "Entrada publica REST (puerto 3000): revisa sesion, permisos y datos antes de reenviar a los sistemas privados." "Node.js + Express" {

                seguridad = component "Seguridad HTTP" "Aplica cabeceras de seguridad, asigna un identificador a cada solicitud y descarta identidades enviadas por el navegador." "Helmet + Express"

                limitador = component "Limitador de solicitudes" "Restringe solicitudes por ruta: sesion, registro, recuperacion, catalogo y direcciones." "express-rate-limit"

                rutas = component "Rutas explicitas" "Define cada operacion /api/v1 con su servicio, politica y tiempo de espera." "ApiGateway + RouteDefinition"

                autenticacion = component "Autenticacion de sesion" "Valida la cookie de sesion firmada y obtiene la identidad del usuario." "AuthenticationPolicy"

                autorizacion = component "Autorizacion por rol" "Comprueba que el rol del usuario pueda ejecutar la operacion." "AuthorizationPolicy"

                contratos = component "Validador de contratos" "Valida cuerpo, parametros, Idempotency-Key y tamano de imagenes." "Zod"

                reenvio = component "Reenviador privado" "Firma el contexto de la solicitud y entrega una copia reciente del catalogo si Inventory falla." "Node.js"

                transporte = component "Transporte privado" "Conexion mTLS con credencial por llamada y corte de circuito tras fallos repetidos." "HTTPS mTLS + JWT interno"

            }

            graphql = container "BFF GraphQL" "Consultas de lectura combinadas y eventos de cocina (puerto 3108)." "Node.js + graphql-js" {

                endpoint = component "Endpoint GraphQL" "Recibe consultas POST en /graphql, con limite de 60 por minuto y cuerpo maximo de 32 KB." "Express"

                contexto = component "Verificador de contexto" "Comprueba la firma del contexto enviado por la entrada y que la sesion siga vigente." "HMAC + cookies"

                validador = component "Validador de consultas" "Permite solo lecturas, limita profundidad, campos y costo (50 puntos) y bloquea la introspeccion." "graphql-js"

                resolvers = component "Resolvers GraphQL" "Resuelven catalog, order, orderSummary, kitchenQueue y salesReport." "graphql-js"

                autenticacion = component "Autenticacion de sesion" "Obtiene la identidad de la sesion para cada resolver." "AuthenticationPolicy"

                autorizacion = component "Autorizacion por rol" "Comprueba rol y propiedad del recurso antes de consultar." "AuthorizationPolicy"

                cargador = component "Cargador de productos" "Agrupa en una sola llamada los productos de un pedido." "DataLoader"

                adaptador = component "Adaptador de subsistemas" "Consulta los sistemas privados con plazo propio y credencial interna." "SubsystemAdapter + mTLS"

                cocina = component "Flujo de eventos de cocina" "Entrega eventos de cocina al navegador y revalida el acceso cada 2 segundos." "SSE + gRPC"

            }

            clients = container "Clients System" "Cuentas, sesiones, perfil, direcciones, tarjetas y correos de cuenta (puerto 3101)." "Node.js + Express + Argon2"

            inventory = container "Inventory System" "Catalogo, imagenes, promociones, sucursales y reservas de stock (puerto 3102)." "Node.js + Express + gRPC"

            orders = container "Orders System" "Cotizacion, registro, anulacion y vencimiento de pedidos (puerto 3103)." "Node.js + Express"

            payments = container "Payments System" "Pagos con Webpay, confirmacion, ventas y cajas (puerto 3104)." "Node.js + Express"

            dispatch = container "Dispatch System" "Cola de despacho, ordenes de cocina y registro de entregas (puerto 3105)." "Node.js + Express + gRPC"

            billing = container "Billing System" "Emision y envio de comprobantes (puerto 3106)." "Node.js + Express"

            reporting = container "Reporting System" "Reportes de ventas a partir de resumenes actualizados por eventos (puerto 3109)." "Node.js + Express"

            storage = container "Storage Coordinator" "Coordina consultas y transacciones sobre MongoDB (puerto 3107)." "Node.js + MongoDB Driver"

            mongodb = container "MongoDB" "Base sandwichdv con las colecciones de cada sistema." "MongoDB (replica set, puerto 27018)" {
                tags "Database"
            }
        }

        // Contexto
        cliente -> sistema "Compra y consulta sus pedidos"
        administrador -> sistema "Administra productos, clientes y personal"
        propietario -> sistema "Consulta catalogo y reportes de ventas"
        cajero -> sistema "Consulta ventas, pagos y comprobantes de su caja"
        despacho -> sistema "Prepara comandas y registra entregas"

        sistema -> webpay "Cobra los pedidos con tarjeta" "HTTPS/REST"
        sistema -> oneclick "Inscribe y elimina tarjetas de prueba" "HTTPS/REST"
        sistema -> gmail "Envia codigos y comprobantes" "SMTP"
        sistema -> geoapify "Valida direcciones y obtiene coordenadas" "HTTPS/REST"
        cliente -> webpay "Paga con tarjeta ficticia" "HTTPS"

        // Personas y frontend
        cliente -> sistema.web "Navega el menu, arma el carrito y paga" "HTTPS"
        administrador -> sistema.web "Administra productos y personal" "HTTPS"
        propietario -> sistema.web "Revisa catalogo y reportes" "HTTPS"
        cajero -> sistema.web "Consulta su caja" "HTTPS"
        despacho -> sistema.web "Consulta y entrega ordenes" "HTTPS"

        sistema.web -> sistema.entry "Consume la API REST y consulta GraphQL" "HTTP/JSON"

        // Entrada publica hacia los sistemas privados
        sistema.entry -> sistema.clients "Resuelve la sesion y gestiona cuentas" "HTTPS (mTLS)"
        sistema.entry -> sistema.inventory "Consulta y administra el catalogo" "HTTPS (mTLS)"
        sistema.entry -> sistema.orders "Cotiza, registra y anula pedidos" "HTTPS (mTLS)"
        sistema.entry -> sistema.payments "Inicia pagos y recibe el retorno de Webpay" "HTTPS (mTLS)"
        sistema.entry -> sistema.dispatch "Consulta la cola y registra entregas" "HTTPS (mTLS)"
        sistema.entry -> sistema.billing "Solicita y consulta comprobantes" "HTTPS (mTLS)"
        sistema.entry -> sistema.reporting "Consulta reportes de ventas" "HTTPS (mTLS)"
        sistema.entry -> sistema.graphql "Reenvia consultas y eventos de cocina" "HTTPS (mTLS)"

        // BFF GraphQL hacia los sistemas privados
        sistema.graphql -> sistema.clients "Comprueba que la sesion siga vigente" "HTTPS (mTLS)"
        sistema.graphql -> sistema.inventory "Consulta productos del catalogo" "HTTPS (mTLS)"
        sistema.graphql -> sistema.orders "Consulta pedidos del cliente" "HTTPS (mTLS)"
        sistema.graphql -> sistema.payments "Consulta el estado del pago" "HTTPS (mTLS)"
        sistema.graphql -> sistema.dispatch "Consulta la cola y recibe eventos de cocina" "HTTPS (mTLS) y gRPC"
        sistema.graphql -> sistema.reporting "Consulta reportes de ventas" "HTTPS (mTLS)"

        // Comunicacion entre sistemas privados
        sistema.orders -> sistema.clients "Lee usuarios, sesiones y datos del cliente" "HTTPS (mTLS)"
        sistema.orders -> sistema.inventory "Verifica disponibilidad y reserva productos" "gRPC"
        sistema.payments -> sistema.orders "Lee pedidos y confirma su pago" "HTTPS (mTLS)"
        sistema.payments -> sistema.inventory "Publica pago aprobado: consume el stock reservado" "HTTPS (mTLS)"
        sistema.payments -> sistema.dispatch "Publica pago aprobado: el pedido entra a la cola" "HTTPS (mTLS)"
        sistema.payments -> sistema.billing "Publica pago aprobado: se emite el comprobante" "HTTPS (mTLS)"
        sistema.payments -> sistema.reporting "Publica pago aprobado: actualiza los reportes" "HTTPS (mTLS)"
        sistema.dispatch -> sistema.orders "Lee pedidos pagados y su estado" "HTTPS (mTLS)"
        sistema.billing -> sistema.payments "Lee las ventas que se facturan" "HTTPS (mTLS)"
        sistema.billing -> sistema.reporting "Publica comprobante emitido" "HTTPS (mTLS)"

        // Proveedores externos
        sistema.payments -> webpay "Crea transacciones y confirma pagos" "HTTPS/REST"
        sistema.clients -> oneclick "Inscribe y elimina tarjetas de prueba" "HTTPS/REST"
        sistema.clients -> geoapify "Valida direcciones y obtiene coordenadas" "HTTPS/REST"
        sistema.clients -> gmail "Envia codigos de verificacion y recuperacion" "SMTP"
        sistema.billing -> gmail "Envia comprobantes por correo" "SMTP"

        // Almacenamiento
        sistema.clients -> sistema.storage "Lee y escribe cuentas y sesiones" "HTTPS (mTLS)"
        sistema.inventory -> sistema.storage "Lee y escribe catalogo y stock" "HTTPS (mTLS)"
        sistema.orders -> sistema.storage "Lee y escribe cotizaciones y pedidos" "HTTPS (mTLS)"
        sistema.payments -> sistema.storage "Lee y escribe pagos y ventas" "HTTPS (mTLS)"
        sistema.dispatch -> sistema.storage "Lee y escribe la cola de despacho" "HTTPS (mTLS)"
        sistema.billing -> sistema.storage "Lee y escribe comprobantes" "HTTPS (mTLS)"
        sistema.reporting -> sistema.storage "Lee y escribe resumenes de ventas" "HTTPS (mTLS)"
        sistema.storage -> sistema.mongodb "Ejecuta consultas y transacciones" "MongoDB"

        // Relaciones internas de la API Gateway de Entrada
        sistema.web -> sistema.entry.seguridad "Envia solicitudes" "HTTP/JSON"
        sistema.entry.seguridad -> sistema.entry.limitador "Entrega la solicitud sin identidades externas"
        sistema.entry.limitador -> sistema.entry.rutas "Permite solicitudes dentro del limite"
        sistema.entry.rutas -> sistema.entry.autenticacion "Identifica a quien consulta"
        sistema.entry.autenticacion -> sistema.entry.autorizacion "Entrega identidad autenticada"
        sistema.entry.autorizacion -> sistema.entry.contratos "Autoriza la operacion"
        sistema.entry.contratos -> sistema.entry.reenvio "Entrega datos validos"
        sistema.entry.reenvio -> sistema.entry.transporte "Envia la solicitud firmada"
        sistema.entry.autenticacion -> sistema.clients "Obtiene la identidad de la sesion" "HTTPS (mTLS)"
        sistema.entry.transporte -> sistema.clients "Reenvia operaciones de cuentas" "HTTPS (mTLS)"
        sistema.entry.transporte -> sistema.inventory "Reenvia operaciones de catalogo" "HTTPS (mTLS)"
        sistema.entry.transporte -> sistema.orders "Reenvia operaciones de pedidos" "HTTPS (mTLS)"
        sistema.entry.transporte -> sistema.payments "Reenvia operaciones de pago" "HTTPS (mTLS)"
        sistema.entry.transporte -> sistema.dispatch "Reenvia operaciones de despacho" "HTTPS (mTLS)"
        sistema.entry.transporte -> sistema.billing "Reenvia operaciones de comprobantes" "HTTPS (mTLS)"
        sistema.entry.transporte -> sistema.reporting "Reenvia consultas de reportes" "HTTPS (mTLS)"
        sistema.entry.transporte -> sistema.graphql "Reenvia consultas GraphQL" "HTTPS (mTLS)"

        // Relaciones internas del BFF GraphQL
        sistema.entry -> sistema.graphql.endpoint "Reenvia consultas GraphQL" "HTTPS (mTLS)"
        sistema.entry -> sistema.graphql.cocina "Reenvia la suscripcion a eventos de cocina" "HTTPS (mTLS)"
        sistema.graphql.endpoint -> sistema.graphql.contexto "Comprueba el contexto firmado"
        sistema.graphql.contexto -> sistema.graphql.validador "Entrega la consulta con contexto valido"
        sistema.graphql.contexto -> sistema.clients "Confirma que la sesion siga vigente" "HTTPS (mTLS)"
        sistema.graphql.validador -> sistema.graphql.resolvers "Permite ejecutar la consulta valida"
        sistema.graphql.resolvers -> sistema.graphql.autenticacion "Verifica la sesion"
        sistema.graphql.autenticacion -> sistema.graphql.autorizacion "Entrega identidad autenticada"
        sistema.graphql.autenticacion -> sistema.clients "Obtiene la identidad de la sesion" "HTTPS (mTLS)"
        sistema.graphql.autorizacion -> sistema.graphql.adaptador "Consulta recursos autorizados"
        sistema.graphql.resolvers -> sistema.graphql.cargador "Pide productos del pedido"
        sistema.graphql.cargador -> sistema.inventory "Consulta productos por lote" "HTTPS (mTLS)"
        sistema.graphql.adaptador -> sistema.inventory "Consulta el catalogo" "HTTPS (mTLS)"
        sistema.graphql.adaptador -> sistema.orders "Consulta pedidos" "HTTPS (mTLS)"
        sistema.graphql.adaptador -> sistema.payments "Consulta el pago" "HTTPS (mTLS)"
        sistema.graphql.adaptador -> sistema.dispatch "Consulta la cola de despacho" "HTTPS (mTLS)"
        sistema.graphql.adaptador -> sistema.reporting "Consulta reportes" "HTTPS (mTLS)"
        sistema.graphql.cocina -> sistema.dispatch "Se suscribe a los eventos de cocina" "gRPC"
        sistema.graphql.cocina -> sistema.clients "Revalida la sesion mientras el flujo esta abierto" "HTTPS (mTLS)"
    }

    views {
        systemContext sistema "C1_Contexto" {
            title "C1 - Contexto del sistema SandwichDV"
            include *
            autoLayout lr
        }

        container sistema "C2_Contenedores" {
            title "C2 - Arquitectura de sistemas de SandwichDV"
            include *
            autoLayout lr
        }

        component sistema.entry "C3_Gateway" {
            title "C3 - Componentes de la API Gateway de Entrada"
            include *
            exclude "element.type==Container -> element.type==Container"
            autoLayout lr
        }

        component sistema.graphql "C3_BFF_GraphQL" {
            title "C3 - Componentes del BFF GraphQL"
            include *
            exclude "element.type==Container -> element.type==Container"
            autoLayout lr
        }

        dynamic sistema "D_Registro_Pedido" {
            title "Flujo - Registro de pedido en SandwichDV"

            1: cliente -> sistema.web "Confirma el pedido desde el checkout" "HTTPS"
            2: sistema.web -> sistema.entry "Envia la solicitud con Idempotency-Key" "HTTP/JSON"
            3: sistema.entry -> sistema.orders "Reenvia la solicitud autorizada" "HTTPS (mTLS)"
            4: sistema.orders -> sistema.clients "Lee cliente y datos de contacto" "HTTPS (mTLS)"
            5: sistema.orders -> sistema.inventory "Comprueba disponibilidad y reserva productos" "gRPC"
            6: sistema.orders -> sistema.storage "Guarda pedido y evento en una transaccion" "HTTPS (mTLS)"
            7: sistema.storage -> sistema.mongodb "Confirma la transaccion" "MongoDB"

            autoLayout lr
        }

        dynamic sistema "D_Consulta_Protegida" {
            title "Flujo - Consulta protegida del resumen de un pedido"

            1: cliente -> sistema.web "Abre el resumen de su pedido" "HTTPS"
            2: sistema.web -> sistema.entry "Consulta orderSummary por GraphQL con su sesion" "HTTP/JSON"
            3: sistema.entry -> sistema.clients "Verifica la sesion" "HTTPS (mTLS)"
            4: sistema.entry -> sistema.graphql "Reenvia la consulta con contexto firmado" "HTTPS (mTLS)"
            5: sistema.graphql -> sistema.clients "Comprueba que la identidad siga vigente" "HTTPS (mTLS)"
            6: sistema.graphql -> sistema.orders "Obtiene el pedido del cliente" "HTTPS (mTLS)"
            7: sistema.graphql -> sistema.payments "Consulta el estado del pago" "HTTPS (mTLS)"
            8: sistema.graphql -> sistema.inventory "Completa nombres e imagenes de productos" "HTTPS (mTLS)"

            autoLayout lr
        }

        dynamic sistema "D_Pago_Webpay" {
            title "Flujo - Pago de un pedido con Webpay y emision del comprobante"

            1: cliente -> sistema.web "Pulsa pagar en el checkout" "HTTPS"
            2: sistema.web -> sistema.entry "Solicita iniciar el pago" "HTTP/JSON"
            3: sistema.entry -> sistema.payments "Reenvia la solicitud autorizada" "HTTPS (mTLS)"
            4: sistema.payments -> webpay "Crea la transaccion y obtiene el token" "HTTPS/REST"
            5: cliente -> webpay "Paga con tarjeta ficticia y se autentica" "HTTPS"
            6: sistema.payments -> webpay "Confirma el resultado desde el servidor" "HTTPS/REST"
            7: sistema.payments -> sistema.storage "Registra pago, venta y evento" "HTTPS (mTLS)"
            8: sistema.payments -> sistema.billing "Publica pago aprobado para emitir el comprobante" "HTTPS (mTLS)"
            9: sistema.billing -> gmail "Envia el comprobante por correo" "SMTP"

            autoLayout lr
        }

        styles {
            element "Person" {
                shape person
                background #56718A
                color #FFFFFF
            }

            element "Software System" {
                shape roundedbox
                background #173B5D
                color #FFFFFF
            }

            element "External" {
                background #7D8FA3
                color #FFFFFF
            }

            element "Container" {
                shape roundedbox
                background #DCEAF7
                color #173B5D
            }

            element "Database" {
                shape cylinder
                background #E5EAF0
                color #243F56
            }

            element "Component" {
                shape box
                background #FFFFFF
                color #173B5D
                stroke #173B5D
                width 520
                height 320
                fontSize 22
            }
        }
    }
}
