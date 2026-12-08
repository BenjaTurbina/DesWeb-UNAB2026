
let carrito = Object.create(null);
const escaparCarrito = texto => String(texto).replace(/[&<>"']/g, caracter => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[caracter]);
const NOMBRE_PROMO_2X1 = 'Promo 2x1: Churrasco Italiano';
const claveCarrito = (productId, promotionId = '') => `${productId}:${promotionId}`;
function unidadesEnCarrito(productId) {
    return Object.values(carrito).reduce((total, item) => total + (item.productId === productId ? item.cantidad * (item.unitsPerItem || 1) : 0), 0);
}

function puedeAgregar(productId, unidades = 1) {
    const card = [...document.querySelectorAll('[data-product-id]')].find(item => item.dataset.productId === productId);
    const available = Number(card?.dataset.branchAvailableQuantity);
    const inCart = unidadesEnCarrito(productId);
    if (!Number.isSafeInteger(available)) return true;
    if (inCart + unidades <= available) return true;
    const status = document.getElementById('cartStockStatus');
    if (status) {
        const branch = window.SandwichCatalogContext?.selectedBranch?.name || 'la sucursal seleccionada';
        status.textContent = `El stock de ${branch} tiene un máximo actual de ${available} ${available === 1 ? 'unidad' : 'unidades'} de este producto; tu carrito ya contiene ${inCart}. Reduce la cantidad para continuar.`;
        status.hidden = false;
    }
    return false;
}

function limpiarAvisoStock() {
    const status = document.getElementById('cartStockStatus');
    if (status) { status.textContent = ''; status.hidden = true; }
}

function validarStockCarrito() {
    for (const item of Object.values(carrito)) {
        if (!item.productId) continue;
        const card = [...document.querySelectorAll('[data-product-id]')].find(candidate => candidate.dataset.productId === item.productId);
        const available = Number(card?.dataset.branchAvailableQuantity);
        if (Number.isSafeInteger(available) && unidadesEnCarrito(item.productId) > available) {
            const status = document.getElementById('cartStockStatus');
            if (status) {
                const branch = window.SandwichCatalogContext?.selectedBranch?.name || 'la sucursal seleccionada';
                status.textContent = `Tu carrito supera el stock de ${branch}. Hay ${available} ${available === 1 ? 'unidad' : 'unidades'} disponibles de “${item.nombre}” y el carrito contiene ${unidadesEnCarrito(item.productId)}. Ajusta la cantidad para continuar.`;
                status.hidden = false;
            }
            return false;
        }
    }
    limpiarAvisoStock();
    return true;
}
for (const item of window.SandwichCart?.read() || []) {
    const id = item.productId || item.name;
    carrito[claveCarrito(id, item.promotionId || '')] = {
        nombre: item.name, precio: item.price, cantidad: item.quantity, image: item.image,
        productId: item.productId, promotionId: item.promotionId,
        unitsPerItem: item.unitsPerItem || 1, chargedUnits: item.chargedUnits || 1
    };
}

function guardarCarrito() {
    const items = Object.values(carrito).map(item => ({
        name: item.nombre, price: item.precio, quantity: item.cantidad, image: item.image || '',
        productId: item.productId, promotionId: item.promotionId,
        unitsPerItem: item.unitsPerItem || 1, chargedUnits: item.chargedUnits || 1
    }));
    return window.SandwichCart?.save(items) === true;
}

function esMartesEnSantiago(fecha = new Date()) {
    return new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Santiago', weekday: 'short'
    }).format(fecha) === 'Tue';
}

function actualizarPromo2x1() {
    const disponible = esMartesEnSantiago() && Boolean(window.SandwichCatalogContext?.promotions?.some(promo => promo.requiredUnits === 2 && promo.chargedUnits === 1));
    const boton = document.getElementById('btnPromo2x1');
    if (boton) {
        boton.disabled = !disponible;
        boton.textContent = disponible ? 'Pedir promoción' : 'Disponible solo los martes';
    }
    return disponible;
}

function inicializarEventos() {
    inicializarCategoriasPedido();

    // Mantener visible el apartado al cerrarse una lista anterior más larga.
    const acordeonFiltros = document.getElementById('acordeonFiltros');
    if (acordeonFiltros) {
        acordeonFiltros.addEventListener('shown.bs.collapse', (evento) => {
            const panel = evento.target;
            if (!panel.matches('.accordion-collapse.show')) return;

            const boton = panel.closest('.accordion-item').querySelector('.accordion-button');
            const posicion = boton.getBoundingClientRect();
            const navbar = document.querySelector('.navbar.sticky-top');
            const limiteSuperior = (navbar ? navbar.getBoundingClientRect().bottom : 0) + 12;

            if (posicion.top < limiteSuperior || posicion.bottom > window.innerHeight) {
                window.scrollBy({
                    top: posicion.top - limiteSuperior,
                    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
                });
            }
        });
    }

    // Conecta el botón que aplica o elimina los filtros del catálogo.
    const btnAplicar = document.getElementById('btnAplicarFiltros');
    if (btnAplicar) {
        btnAplicar.style.transition = 'all 0.4s cubic-bezier(.35,-0.01,.63,.99)';
        btnAplicar.addEventListener('click', manejarFiltros);
    }

    // Prepara los botones de cantidad y los cambios del carrito.
    inicializarBotonesCarrito();

    // La identificación se solicita dentro del checkout, no para visitarlo.
    const btnIrPagar = document.getElementById('btnIrPagar');
    if (btnIrPagar) {
        btnIrPagar.addEventListener('click', () => {
            actualizarPromo2x1();
            if (!validarStockCarrito()) return;
            const items = Object.values(carrito).map(datos => ({
                name: datos.nombre, price: datos.precio, quantity: datos.cantidad, image: datos.image || '',
                productId: datos.productId, promotionId: datos.promotionId,
                unitsPerItem: datos.unitsPerItem || 1, chargedUnits: datos.chargedUnits || 1
            }));
            if (!items.length) return;
            const guardado = window.SandwichCart?.save(items) === true;
            const error = document.getElementById('checkoutCartError');
            if (error) error.hidden = guardado;
            if (guardado) window.location.href = 'checkout.html';
        });
    }

    // Conecta la promoción con el producto correspondiente del catálogo.
    const btnPromo1 = document.getElementById('btnPromo2x1');
    if (btnPromo1) {
        btnPromo1.addEventListener('click', agregarPromo2x1);
        actualizarPromo2x1();
        setInterval(actualizarPromo2x1, 30000);
        window.addEventListener('focus', actualizarPromo2x1);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) actualizarPromo2x1();
        });
    }
    renderizarCarrito();
}

function inicializarCategoriasPedido() {
    const navegacion = document.querySelector('.categorias-pedido');
    const navbar = document.querySelector('.navbar.sticky-top');
    if (!navegacion || !navbar) return;

    const formatoCompacto = window.matchMedia('(max-width: 1199.98px)');
    const enlaces = [...navegacion.querySelectorAll('a')];
    const titulos = enlaces.map(enlace => document.getElementById(enlace.hash.slice(1)));
    let limiteSuperior = 0;
    let actualizacionPendiente = false;

    function actualizarCategoriaActiva() {
        actualizacionPendiente = false;
        if (!formatoCompacto.matches) return;
        let activa = 0;
        titulos.forEach((titulo, indice) => {
            if (titulo.getBoundingClientRect().top <= limiteSuperior + 20) activa = indice;
        });
        // En pantallas altas, el final de página puede limitar el salto a Bebidas.
        if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
            activa = titulos.length - 1;
        }
        enlaces.forEach((enlace, indice) => {
            if (indice === activa) enlace.setAttribute('aria-current', 'location');
            else enlace.removeAttribute('aria-current');
        });
    }

    function actualizarMedidas() {
        const altoNavbar = navbar.getBoundingClientRect().height;
        const altoCategorias = navegacion.getBoundingClientRect().height;
        document.documentElement.style.setProperty('--alto-navbar-pedido', `${altoNavbar}px`);
        document.documentElement.style.setProperty('--alto-categorias-pedido', `${altoCategorias}px`);
        limiteSuperior = altoNavbar + altoCategorias;
        actualizarCategoriaActiva();
    }

    function cambiarFormato() {
        // Al ocultar los filtros, ningún criterio invisible debe ocultar productos.
        const btnAplicar = document.getElementById('btnAplicarFiltros');
        if (formatoCompacto.matches && btnAplicar?.classList.contains('btn-danger')) manejarFiltros();
        actualizarMedidas();
    }

    enlaces.forEach((enlace, indice) => {
        enlace.addEventListener('click', () => titulos[indice].focus({ preventScroll: true }));
    });
    window.addEventListener('scroll', () => {
        if (!actualizacionPendiente && formatoCompacto.matches) {
            actualizacionPendiente = true;
            window.requestAnimationFrame(actualizarCategoriaActiva);
        }
    }, { passive: true });
    formatoCompacto.addEventListener('change', cambiarFormato);
    const medidas = new ResizeObserver(actualizarMedidas);
    medidas.observe(navbar);
    medidas.observe(navegacion);
    cambiarFormato();
}

function manejarFiltros() {
    const btnAplicar = document.getElementById('btnAplicarFiltros');
    const checkboxes = document.querySelectorAll('.Panel_filtro input[type="checkbox"]');
    const productos = document.querySelectorAll('.sandiwch-grid > .col, .pedido-grid > .col');
    
    const filtrosEstanAplicados = btnAplicar.classList.contains('btn-danger');

    if (filtrosEstanAplicados) {
        // Limpia los filtros y vuelve a mostrar todos los productos.
        checkboxes.forEach(cb => cb.checked = false);
        if (productos.length > 0) {
            productos.forEach(producto => producto.classList.remove('d-none'));
        }
        btnAplicar.classList.remove('btn-danger', 'text-white');
        btnAplicar.classList.add('btn-dark', 'text-dark');
        btnAplicar.textContent = 'Aplicar filtros';
    } else {
        // Muestra los productos que coinciden con las opciones seleccionadas.
        const checkboxesMarcados = Array.from(checkboxes).filter(cb => cb.checked);
        if (checkboxesMarcados.length === 0) return;

        const filtrosSeleccionados = checkboxesMarcados.map(cb => {
            const label = document.querySelector(`label[for="${cb.id}"]`);
            return label ? label.textContent.trim().toLowerCase() : "";
        }).filter(texto => texto !== ""); 

        productos.forEach(producto => {
            const badges = producto.querySelectorAll('.badge');
            const etiquetasProducto = Array.from(badges).map(badge => 
                badge.textContent.trim().toLowerCase().replace(/🌱/g, '').trim()
            );

            const cumpleFiltros = filtrosSeleccionados.every(filtro => {
                return etiquetasProducto.some(etiqueta => 
                    etiqueta.includes(filtro) || filtro.includes(etiqueta)
                );
            });

            if (cumpleFiltros) {
                producto.classList.remove('d-none'); 
            } else {
                producto.classList.add('d-none'); 
            }
        });

        btnAplicar.classList.remove('btn-dark', 'text-dark');
        btnAplicar.classList.add('btn-danger', 'text-white');
        btnAplicar.textContent = 'Eliminar filtros';
    }
}

function inicializarBotonesCarrito() {
    const botonesAgregar = document.querySelectorAll('.bloque_producto .btn-dark');

    botonesAgregar.forEach(boton => {
        if (boton.dataset.cartBound) return;
        boton.dataset.cartBound = 'true';
        const tarjeta = boton.closest('.card-body');
        const nombre = tarjeta.querySelector('.card-title').textContent.trim();
        const productId = boton.closest('.bloque_producto')?.dataset.productId;
        const clave = claveCarrito(productId);
        const precioTexto = tarjeta.querySelector('p.fw-bold').textContent;
        const precioNumero = parseInt(precioTexto.replace('$', '').replace(/\./g, '').trim());

        // El CSS anima el cambio entre el botón simple y los controles de cantidad.
        boton.innerHTML = `
            <div class="producto-control d-flex align-items-center justify-content-end w-100 h-100">
                <div class="controles-extra d-flex align-items-center justify-content-start">
                    <span class="fs-5 lh-1 btn-restar fw-bold text-white d-flex align-items-center justify-content-center h-100">-</span>
                    <span class="fw-bold mb-0 cantidad-texto fs-6 text-white d-flex align-items-center justify-content-center h-100">1</span>
                </div>
                <span class="fs-5 lh-1 btn-sumar fw-bold text-white d-flex align-items-center justify-content-center h-100">+</span>
            </div>`;
        actualizarControlCantidad(boton, carrito[clave]?.cantidad || 0);

        boton.addEventListener('click', function(evento) {
            if (evento.target.closest('.btn-restar') && this.classList.contains('expandido')) {
                if (!carrito[clave]) return;
                if (carrito[clave].cantidad > 1) {
                    carrito[clave].cantidad--;
                    limpiarAvisoStock();
                    actualizarControlCantidad(this, carrito[clave].cantidad);
                    renderizarCarrito();
                } else {
                    eliminarDelCarrito(clave);
                }
                return;
            }
            if (this.classList.contains('expandido') && !evento.target.closest('.btn-sumar')) return;
            if (!productId) return;
            if (!puedeAgregar(productId)) return;
            if (!carrito[clave]) carrito[clave] = { nombre, precio: precioNumero, cantidad: 0, productId, image: boton.closest('.card')?.querySelector('img')?.getAttribute('src') || '' };
            carrito[clave].cantidad++;
            limpiarAvisoStock();
            actualizarControlCantidad(this, carrito[clave].cantidad);
            renderizarCarrito();
        });
    });
}

function actualizarControlCantidad(boton, cantidad) {
    const expandido = cantidad > 0;
    boton.classList.toggle('expandido', expandido);
    boton.classList.toggle('rounded-pill', expandido);
    boton.classList.toggle('rounded-circle', !expandido);
    boton.querySelector('.controles-extra').setAttribute('aria-hidden', String(!expandido));
    if (expandido) boton.querySelector('.cantidad-texto').textContent = cantidad;
}

function actualizarCarritoDesdeCatalogo(productos) {
    const porId = new Map(productos.map(producto => [producto.id, producto]));
    const siguiente = Object.create(null);
    let cambios = false;
    for (const [clave, datos] of Object.entries(carrito)) {
        const producto = porId.get(datos.productId);
        if (!producto) { siguiente[clave] = datos; continue; }
        const precio = datos.promotionId ? producto.price * (datos.chargedUnits || 1) : producto.price;
        const image = producto.image?.url || datos.image || '';
        cambios ||= (!datos.promotionId && producto.name !== datos.nombre) || precio !== datos.precio || image !== datos.image;
        siguiente[clave] = { ...datos, nombre: datos.promotionId ? datos.nombre : producto.name, precio, image };
    }
    carrito = siguiente;
    renderizarCarrito();
    validarStockCarrito();
    return cambios;
}

function restaurarBotonesCarrito() {
    for (const tarjeta of document.querySelectorAll('[data-product-id]')) {
        const boton = tarjeta.querySelector('.producto-agregar');
        if (boton) actualizarControlCantidad(boton, carrito[claveCarrito(tarjeta.dataset.productId)]?.cantidad || 0);
    }
}

function agregarPromo2x1() {
    if (!actualizarPromo2x1()) return;
    const nombrePromo = NOMBRE_PROMO_2X1;
    const promocion = window.SandwichCatalogContext?.promotions?.find(promo => promo.requiredUnits === 2 && promo.chargedUnits === 1);
    const clave = promocion && claveCarrito(promocion.productId, promocion.id);
    const tarjeta = promocion && document.querySelector(`[data-product-id="${promocion.productId}"]`);
    if (!tarjeta) return;
    const precioPromo = Number(tarjeta.querySelector('p.fw-bold').textContent.replace(/\D/g, '')) * promocion.chargedUnits;

    if (!puedeAgregar(promocion.productId, promocion.requiredUnits)) return;
    if (carrito[clave]) {
        carrito[clave].cantidad++;
    } else {
        carrito[clave] = { nombre: nombrePromo, precio: precioPromo, cantidad: 1, productId: promocion.productId, promotionId: promocion.id, unitsPerItem: promocion.requiredUnits, chargedUnits: promocion.chargedUnits };
    }

    limpiarAvisoStock();
    renderizarCarrito();

    const elementoCarrito = document.getElementById('carritoOffcanvas');
    if (elementoCarrito) {
        const carritoOffcanvas = bootstrap.Offcanvas.getInstance(elementoCarrito) || new bootstrap.Offcanvas(elementoCarrito);
        carritoOffcanvas.show();
    }
}

function renderizarCarrito() {
    const contenedor = document.getElementById('contenido-carrito');
    const totalElemento = document.querySelector('.offcanvas-body .mt-auto span:last-child');
    
    // Actualiza la lista, las cantidades y el total del carrito.
    const badgeCarrito = document.getElementById('contador-carrito'); 
    let totalItems = 0; // Contador de la cantidad de productos

    const btnIrPagar = document.getElementById('btnIrPagar');
    if (btnIrPagar) btnIrPagar.disabled = Object.keys(carrito).length === 0;
    const checkoutError = document.getElementById('checkoutCartError');
    if (checkoutError) checkoutError.hidden = guardarCarrito();

    // Muestra un aviso cuando el carrito queda vacío.
    if (Object.keys(carrito).length === 0) {
        contenedor.innerHTML = '<p class="text-muted text-center mt-5">Tu carrito está vacío.</p>';
        totalElemento.textContent = '$ 0';
        
        // Oculta el contador cuando el carrito está vacío.
        if (badgeCarrito) badgeCarrito.classList.add('d-none');
        return;
    }

    let htmlCarrito = '';
    let totalPrecio = 0;

    // Recorre los productos del carrito para preparar sus filas.
    for (const [clave, datos] of Object.entries(carrito)) {
        const nombre = datos.nombre;
        const subtotal = datos.precio * datos.cantidad;
        totalPrecio += subtotal;
        
        // Suma las unidades de cada producto al contador del carrito.
        totalItems += datos.cantidad; 
        
        htmlCarrito += `
            <div class="d-flex flex-column mb-3 pb-3 border-bottom">
                <div class="d-flex justify-content-between align-items-start mb-2">
                    <h6 class="mb-0 fw-bold lh-sm pe-2">${escaparCarrito(nombre)}</h6>
                    <span class="fw-bold text-nowrap">$ ${subtotal.toLocaleString('es-CL')}</span>
                </div>
                
                <div class="d-flex justify-content-between align-items-center">
                    <div class="d-flex align-items-center border rounded-pill bg-light shadow-sm" style="width: 85px; height: 32px; justify-content: space-between;">
                        <span class="fw-bold text-dark px-2 fs-5 lh-1 btn-restar-carrito" data-clave="${escaparCarrito(clave)}" style="cursor: pointer; user-select: none;">-</span>
                        <span class="fw-bold text-dark fs-6">${datos.cantidad}</span>
                        <span class="fw-bold text-dark px-2 fs-5 lh-1 btn-sumar-carrito" data-clave="${escaparCarrito(clave)}" style="cursor: pointer; user-select: none;">+</span>
                    </div>
                    
                    <button class="btn btn-sm text-danger p-0 btn-eliminar-item" data-clave="${escaparCarrito(clave)}" aria-label="Eliminar">
                        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" fill="currentColor" viewBox="0 0 16 16">
                            <path d="M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14zm0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16z"/>
                            <path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/>
                        </svg>
                    </button>
                </div>
            </div>
        `;
    }

    // Coloca las filas preparadas dentro del panel del carrito.
    contenedor.innerHTML = htmlCarrito;
    totalElemento.textContent = '$ ' + totalPrecio.toLocaleString('es-CL');

    // Muestra el contador con la cantidad total de productos.
    if (badgeCarrito) {
        badgeCarrito.textContent = totalItems;
        badgeCarrito.classList.remove('d-none'); // Quita la clase que lo ocultaba
    }

    // Conecta los botones para cambiar cantidades o quitar productos.
    contenedor.querySelectorAll('.btn-eliminar-item').forEach(boton => {
        boton.addEventListener('click', function() {
            eliminarDelCarrito(this.getAttribute('data-clave'));
        });
    });

    contenedor.querySelectorAll('.btn-sumar-carrito').forEach(boton => {
        boton.addEventListener('click', function() {
            const nombre = this.getAttribute('data-clave');
            if (carrito[nombre]?.promotionId && !actualizarPromo2x1()) return;
            if (carrito[nombre]?.productId && !puedeAgregar(carrito[nombre].productId, carrito[nombre].unitsPerItem || 1)) return;
            carrito[nombre].cantidad++;
            limpiarAvisoStock();
            sincronizarBotonTarjeta(nombre, carrito[nombre].cantidad);
            renderizarCarrito();
        });
    });

    contenedor.querySelectorAll('.btn-restar-carrito').forEach(boton => {
        boton.addEventListener('click', function() {
            const nombre = this.getAttribute('data-clave');
            if (carrito[nombre].cantidad > 1) {
                carrito[nombre].cantidad--;
                limpiarAvisoStock();
                sincronizarBotonTarjeta(nombre, carrito[nombre].cantidad);
                renderizarCarrito(); 
            } else {
                eliminarDelCarrito(nombre);
            }
        });
    });
}

function sincronizarBotonTarjeta(nombre, nuevaCantidad) {
    const tarjetas = document.querySelectorAll('[data-product-id]');
    tarjetas.forEach(tarjeta => {
        if (claveCarrito(tarjeta.dataset.productId) === nombre) {
            const boton = tarjeta.querySelector('.producto-agregar');
            if (boton) actualizarControlCantidad(boton, nuevaCantidad);
        }
    });
}

function eliminarDelCarrito(nombre) {
    delete carrito[nombre];
    limpiarAvisoStock();
    sincronizarBotonTarjeta(nombre, 0);
    renderizarCarrito();
}

document.addEventListener('DOMContentLoaded', inicializarEventos);
