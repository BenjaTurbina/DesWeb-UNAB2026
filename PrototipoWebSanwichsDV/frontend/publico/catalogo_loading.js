// Carga los productos desde el servidor y crea las tarjetas del catálogo.
(() => {
    'use strict';
    const root = document.documentElement;
    const currency = new Intl.NumberFormat('es-CL');
    root.classList.add('catalog-loading');

    function addSkeleton(card, template) {
        card.inert = true;
        card.setAttribute('aria-busy', 'true');
        card.append(template.content.cloneNode(true));
    }

    function revealCard(card) {
        card.querySelector('.product-skeleton')?.remove();
        card.classList.add('product-ready');
        card.inert = false;
        card.setAttribute('aria-busy', 'false');
    }

    // Crea la tarjeta con los datos del producto y espera a que su imagen esté lista.
    function createCard(product, template) {
        const drink = product.category === 'drinks';
        const wrapper = document.createElement('div');
        wrapper.className = 'col';
        wrapper.id = `producto-${product.id}`;
        const card = document.createElement('div');
        card.className = 'card shadow-sm rounded-4 bloque_producto' + (drink ? ' h-100' : '');
        card.dataset.productId = product.id;
        // Solo la estructura es fija. Los textos y rutas provienen de la API.
        card.innerHTML = `
            <div class="row g-0 h-100">
                <div class="${drink ? 'col-4' : 'col-4 col-lg-3'} producto-imagen">
                    <div class="h-100 d-flex align-items-center justify-content-center producto-imagen-marco">
                        <img class="img-fluid rounded-start-3 h-100 w-100 object-fit-cover" decoding="async">
                        <span class="producto-sin-imagen text-muted small p-3" hidden>Imagen no disponible.</span>
                    </div>
                </div>
                <div class="${drink ? 'col-8' : 'col-8 col-lg-5'} producto-detalles">
                    <div class="card-body py-3 h-100 d-flex flex-column justify-content-between">
                        <div><h6 class="card-title fw-bold mb-1"></h6><p class="card-text text-muted small mb-2 lh-sm"></p></div>
                        <div class="d-flex justify-content-between align-items-end producto-compra pe-2 mt-2">
                            <div><h6 class="text-muted small mb-0">Precio</h6><p class="mb-0 fw-bold fs-6"></p></div>
                            <button type="button" class="btn btn-dark rounded-circle d-flex align-items-center justify-content-center shadow-sm producto-agregar"><span class="fs-5 lh-1 mb-0" aria-hidden="true">+</span></button>
                        </div>
                    </div>
                </div>
                ${drink ? '' : '<hr class="d-lg-none m-0 text-muted opacity-25"><div class="col-12 col-lg-4 p-3 border-start-lg border-muted producto-etiquetas"><div class="d-flex flex-wrap gap-2"></div></div>'}
            </div>`;
        card.querySelector('.card-title').textContent = product.name;
        card.querySelector('.card-text').textContent = product.description;
        card.querySelector('p.fw-bold').textContent = '$ ' + currency.format(product.price);
        const button = card.querySelector('button');
        button.disabled = !product.available;
        button.setAttribute('aria-label', `Añadir ${product.name} al carrito`);
        const tags = card.querySelector('.producto-etiquetas .d-flex');
        for (const label of product.tags || []) {
            if (!tags) break;
            const tag = document.createElement('span');
            tag.className = 'badge rounded-pill bg-white text-dark border px-3 py-2 shadow-sm';
            tag.textContent = label;
            tags.append(tag);
        }
        addSkeleton(card, template);
        if (drink) card.querySelector('.skeleton-tags')?.remove();
        wrapper.append(card);

        const image = card.querySelector('img');
        image.alt = product.name;
        const ready = new Promise(resolve => {
            let finished = false;
            const finish = () => {
                if (finished) return;
                finished = true;
                clearTimeout(timeout);
                revealCard(card);
                resolve();
            };
            // Termina la espera de la imagen después de diez segundos para habilitar la tarjeta.
            const timeout = setTimeout(finish, 10000);
            image.addEventListener('load', finish, { once: true });
            image.addEventListener('error', () => {
                image.hidden = true;
                card.querySelector('.producto-sin-imagen').hidden = false;
                finish();
            }, { once: true });
            image.src = product.image?.url || '';
            if (image.complete && image.naturalWidth > 0) finish();
        });
        return { wrapper, ready };
    }

    document.addEventListener('DOMContentLoaded', () => {
        const catalog = document.getElementById('catalogoProductos');
        const template = document.getElementById('productoSkeleton');
        if (!catalog || !template) { root.classList.remove('catalog-loading'); return; }
        const state = document.getElementById('catalogoEstado');
        const message = document.getElementById('catalogoMensaje');
        const retry = document.getElementById('catalogoReintentar');
        const filterButton = document.getElementById('btnAplicarFiltros');
        const containers = new Map([...catalog.querySelectorAll('[data-product-category]')]
            .map(container => [container.dataset.productCategory, container]));
        let loading = false, dirty = false;

        function enableFilters(enabled) {
            if (!filterButton) return;
            filterButton.classList.toggle('disabled', !enabled);
            filterButton.setAttribute('aria-disabled', String(!enabled));
        }

        function showPlaceholders(container) {
            const drink = container.dataset.productCategory === 'drinks';
            const previousCount = container.querySelectorAll('.bloque_producto[data-product-id]').length;
            const count = previousCount || Number(container.dataset.skeletonCount) || 4;
            const placeholders = document.createDocumentFragment();
            // Reserva varias tarjetas antes de recibir el catálogo para mantener el espacio de cada sección.
            for (let index = 0; index < count; index++) {
                const placeholder = document.createElement('div');
                placeholder.className = 'col';
                placeholder.setAttribute('aria-hidden', 'true');
                const card = document.createElement('div');
                card.className = 'card shadow-sm rounded-4 bloque_producto catalog-placeholder' + (drink ? ' catalog-placeholder-drink h-100' : '');
                addSkeleton(card, template);
                if (drink) card.querySelector('.skeleton-tags')?.remove();
                placeholder.append(card);
                placeholders.append(placeholder);
            }
            container.replaceChildren(placeholders);
        }

        // Carga el catálogo, reemplaza las tarjetas de espera y permite reintentar si falla.
        async function loadCatalog() {
            if (loading) return;
            loading = true;
            dirty = false;
            root.classList.add('catalog-loading');
            catalog.setAttribute('aria-busy', 'true');
            state.hidden = false;
            retry.hidden = true;
            retry.disabled = true;
            enableFilters(false);
            message.textContent = 'Cargando productos…';
            for (const container of containers.values()) showPlaceholders(container);
            try {
                const products = []; let stale = false;
                try { window.SandwichCatalogContext = (await window.SandwichApi.catalogContext()).data; window.actualizarPromo2x1?.(); } catch { window.SandwichCatalogContext = null; }
                // Consulta todas las páginas para mostrar también los productos que no llegaron en la primera respuesta.
                let page = 1, totalPages = 1;
                do {
                    const response = await window.SandwichApi.products({ limit: 100, page, available: true });
                    products.push(...response.data);
                    stale ||= response.meta.stale === true;
                    totalPages = response.meta.totalPages;
                    page++;
                } while (page <= totalPages);
                for (const container of containers.values()) container.replaceChildren();
                const ready = [], ids = new Set();
                for (const product of products) {
                    const container = containers.get(product.category);
                    if (!container || ids.has(product.id)) continue;
                    ids.add(product.id);
                    const card = createCard(product, template);
                    if (stale) card.wrapper.querySelector('button').disabled = true;
                    container.append(card.wrapper);
                    ready.push(card.ready);
                }
                const cartChanged = window.actualizarCarritoDesdeCatalogo?.(products);
                window.inicializarBotonesCarrito?.();
                message.textContent = stale ? 'Mostramos el último catálogo consultado. Espera a que se restablezca la conexión para añadir productos.' : cartChanged ? 'Actualizamos tu carrito con los precios y productos disponibles.' : ids.size ? `${ids.size} productos disponibles.` : 'No hay productos disponibles en este momento.';
                state.hidden = ids.size > 0 && !cartChanged && !stale;
                retry.hidden = !stale;
                enableFilters(ids.size > 0);
                await Promise.all(ready);
                if (!stale) window.restaurarBotonesCarrito?.();
                if (filterButton?.classList.contains('btn-danger')) {
                    filterButton.classList.remove('btn-danger');
                    window.manejarFiltros?.();
                }
            } catch {
                for (const container of containers.values()) container.replaceChildren();
                message.textContent = 'No se pudo cargar el catálogo. Comprueba que el servidor y MongoDB estén en ejecución.';
                retry.hidden = false;
            } finally {
                root.classList.remove('catalog-loading');
                catalog.setAttribute('aria-busy', 'false');
                retry.disabled = false;
                loading = false;
                if (dirty && !document.hidden) loadCatalog();
            }
        }
        retry.addEventListener('click', loadCatalog);
        window.addEventListener('storage', event => {
            if (event.key !== 'sandwichdv:catalog-updated') return;
            dirty = true;
            if (!document.hidden) loadCatalog();
        });
        document.addEventListener('visibilitychange', () => { if (!document.hidden && dirty) loadCatalog(); });
        loadCatalog();
    }, { once: true });
})();
