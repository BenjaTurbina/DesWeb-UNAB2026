/* Administración conectada: cada cambio se confirma en la API antes de mostrarlo. */
(() => {
    'use strict';
    const $ = id => document.getElementById(id), api = window.SandwichApi;
    const money = amount => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(amount);
    const normalize = value => String(value).toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const categoryNames = { sandwiches: 'Sándwiches', wraps: 'Wraps', drinks: 'Bebidas' };
    const roleNames = { administrator: 'Administrador', cashier: 'Cajero virtual', dispatch: 'Encargado de despacho', owner: 'Dueño' };
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const time = value => new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
    let products = [], users = [], invoices = [], currentUser = null, reportBestSeller;
    let editingId = null, editingUserId = null, selectedImage = '', selectedImageInput = null;
    let imageReadVersion = 0, imageLoading = false, savingProduct = false, savingUser = false;
    let productsVersion = 0, usersVersion = 0, reportVersion = 0, dispatchVersion = 0, sessionVersion = 0;
    let cancellationInvoiceId = null, dispatchOrderId = null, toastTimer;
    const productWrites = new Set(), userWrites = new Set();

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function icon(name) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.classList.add('icon'); svg.setAttribute('aria-hidden', 'true');
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', '#i-' + name); svg.append(use); return svg;
    }
    function status(id, message = '') { $(id).textContent = message; $(id).hidden = !message; }
    function showToast(title, message) {
        clearTimeout(toastTimer); $('toastTitle').textContent = title; $('toastMessage').textContent = message;
        $('adminToast').hidden = false; toastTimer = setTimeout(() => { $('adminToast').hidden = true; }, 7500);
    }
    function errorText(error) {
        const details = [...new Set((error.fields || []).map(field => field.message))];
        return error.message + (details.length ? ' ' + details.join(' ') : '');
    }
    function failure(error, target) {
        status(target, errorText(error));
        if (error.status === 401 || error.status === 403) {
            lockAccess('Tu sesión o tus permisos cambiaron. Vuelve a comprobar el acceso.');
            $('accessRetry').hidden = false;
        }
    }
    async function allPages(method, filters = {}) {
        const data = []; let page = 1, totalPages = 1;
        do {
            const response = await method({ ...filters, page, limit: 100 });
            data.push(...response.data); totalPages = response.meta.totalPages; page++;
        } while (page <= totalPages);
        return data;
    }
    async function busyForm(form, work) {
        const controls = [...form.querySelectorAll('button,input,select,textarea')];
        const disabled = controls.map(control => control.disabled);
        controls.forEach(control => { control.disabled = true; });
        try { return await work(); }
        finally { controls.forEach((control, index) => { control.disabled = disabled[index]; }); }
    }
    function notifyCatalog() {
        // La señal no contiene productos ni credenciales: la tienda consulta otra vez la API.
        try { localStorage.setItem('sandwichdv:catalog-updated', String(Date.now())); } catch { /* Se conserva la recarga manual. */ }
    }
    function lockAccess(message) {
        $('adminShell').hidden = true; $('adminShell').inert = true; $('adminAccess').hidden = false;
        $('accessStatus').textContent = message; $('adminLogin').hidden = true; $('accessLogout').hidden = !currentUser;
        productsVersion++; usersVersion++; reportVersion++; dispatchVersion++;
        document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    }
    function roleAccess(user) {
        ['productsStatus', 'reportStatus', 'usersStatus', 'dispatchStatus'].forEach(id => status(id));
        const commerce = ['administrator', 'owner'].includes(user.role), dispatch = ['administrator', 'dispatch'].includes(user.role);
        for (const [id, allowed] of Object.entries({ productos: commerce, facturas: commerce, usuarios: user.role === 'administrator', despacho: dispatch })) {
            $(id).hidden = !allowed; document.querySelector(`.side-nav a[href="#${id}"]`).hidden = !allowed;
        }
        document.querySelector('.metrics-grid').hidden = !commerce;
        document.querySelector('.sales-panel').parentElement.hidden = !commerce;
        document.querySelector('.page-heading > a').hidden = !commerce;
        $('reportStatus').hidden = true; $('pageTitle').textContent = commerce ? 'Panel de Administración' : 'Panel de Despacho';
        $('adminName').textContent = user.name; $('adminRole').textContent = roleNames[user.role];
    }
    async function checkSession() {
        const version = ++sessionVersion;
        lockAccess('Comprobando tu sesión…'); $('accessRetry').hidden = true; $('accessLogout').hidden = true;
        try {
            const session = await api.session();
            if (version !== sessionVersion) return;
            currentUser = session.user;
            if (!session.authenticated) { currentUser = null; $('accessStatus').textContent = 'Inicia sesión con una cuenta del equipo autorizada.'; $('adminLogin').hidden = false; return; }
            if (!['administrator', 'owner', 'dispatch'].includes(currentUser.role)) { $('accessStatus').textContent = 'Esta cuenta no tiene permisos para acceder al panel.'; $('accessLogout').hidden = false; return; }
            roleAccess(currentUser); $('adminAccess').hidden = true; $('adminShell').hidden = false; $('adminShell').inert = false;
            await refreshData();
        } catch (error) { $('accessStatus').textContent = errorText(error); $('accessRetry').hidden = false; }
    }
    async function logout() {
        try {
            await api.logout(); currentUser = null; products = []; users = []; invoices = [];
            $('productList').replaceChildren(); $('userList').replaceChildren(); $('invoiceRows').replaceChildren(); $('dispatchList').replaceChildren();
            $('dispatchSheet').replaceChildren(); $('salesChart').replaceChildren(); $('bestSeller').replaceChildren();
            $('cancelPurchaseForm').reset(); $('cancellationDescription').textContent = ''; $('invoiceTotals').textContent = '';
            ['dailyRevenue', 'dailyInvoices', 'averageSale', 'invoiceSummary', 'invoicesBadge'].forEach(id => { $(id).textContent = '—'; });
            reportBestSeller = undefined;
            resetForm(); resetUserForm(); await checkSession();
        }
        catch (error) { showToast('No se pudo cerrar la sesión', errorText(error)); }
    }
    async function refreshData() {
        if (!currentUser) return;
        $('adminConnection').textContent = 'Actualizando…'; $('refreshAdmin').disabled = true;
        const tasks = [];
        if (['administrator', 'owner'].includes(currentUser.role)) tasks.push(loadProducts(), loadReport());
        if (['administrator', 'dispatch'].includes(currentUser.role)) tasks.push(loadDispatch());
        if (currentUser.role === 'administrator') tasks.push(loadUsers());
        await Promise.allSettled(tasks);
        $('adminConnection').textContent = document.querySelector('.connection-status:not([hidden])') ? 'Revisar conexión' : 'Actualizado'; $('refreshAdmin').disabled = false;
    }

    function updateCatalogSummary() {
        const visible = products.filter(product => product.visible).length, available = products.filter(product => product.visible && product.available).length;
        $('navProductCount').textContent = products.length; $('productCount').textContent = products.length;
        $('productSummary').textContent = `${visible} visibles · ${available} disponibles para pedir`;
        $('availabilityLabel').textContent = `${available} de ${products.length} disponibles`;
        $('availabilityBar').style.setProperty('--active-width', `${products.length ? available / products.length * 100 : 0}%`);
        $('catalogSummary').textContent = `${products.length} productos · ${visible} visibles · ${products.length - visible} ocultos.`;
    }
    async function loadProducts() {
        const version = ++productsVersion; status('productsStatus', 'Consultando productos…');
        try { const data = await allPages(api.products, { scope: 'admin' }); if (version !== productsVersion) return; products = data; renderCatalog(); updateCatalogSummary(); renderBestSeller(); status('productsStatus'); }
        catch (error) { if (version === productsVersion) { products = []; renderCatalog(); $('catalogEmpty').hidden = true; failure(error, 'productsStatus'); } }
    }
    function productBody(product) { return { name: product.name, description: product.description, price: product.price, category: product.category, tags: product.tags, visible: product.visible, available: product.available, image: { id: product.image.id } }; }
    function acceptProduct(product) {
        const index = products.findIndex(item => item.id === product.id);
        if (index < 0) products.push(product); else products[index] = product;
        products.sort((a, b) => a.displayOrder - b.displayOrder || a.id.localeCompare(b.id));
        renderCatalog(); updateCatalogSummary(); renderBestSeller();
        if (editingId === product.id) { $('productActive').checked = product.visible; $('productAvailable').checked = product.available; updatePreview(); }
        notifyCatalog();
    }
    function renderCatalog() {
        const search = normalize($('productSearch').value.trim()), category = $('categoryFilter').value, state = $('visibilityFilter').value;
        const matching = products.filter(product => (!search || normalize(product.name + ' ' + product.tags.join(' ')).includes(search)) && (!category || product.category === category) && (!state || product.visible === (state === 'active')));
        $('productList').replaceChildren(); $('catalogEmpty').hidden = matching.length > 0; $('catalogResultCount').textContent = `${matching.length} de ${products.length} productos`;
        matching.forEach(product => {
            const row = element('article', 'product-row' + (product.visible ? '' : ' is-inactive')), identity = element('div', 'product-identity');
            const image = element('img', 'product-thumbnail'); image.src = product.image.url; image.alt = product.name; image.loading = 'lazy';
            const details = element('div', 'product-details'), title = element('h4', '', product.name); title.id = 'product-title-' + product.id; row.setAttribute('aria-labelledby', title.id);
            details.append(title, element('p', '', categoryNames[product.category] + (product.available ? '' : ' · No disponible')), element('p', 'product-description', product.description));
            const tags = element('div', 'product-tags'); product.tags.forEach(tag => tags.append(element('span', '', tag))); details.append(tags); identity.append(image, details);
            const toggle = element('div', 'product-toggle'), label = element('label', 'switch'), input = element('input');
            input.type = 'checkbox'; input.checked = product.visible; input.id = 'product-toggle-' + product.id;
            input.setAttribute('role', 'switch'); input.setAttribute('aria-label', 'Mostrar ' + product.name); input.disabled = savingProduct || productWrites.has(product.id);
            input.addEventListener('change', async () => {
                productWrites.add(product.id); input.disabled = true; const visible = input.checked; status('productsStatus');
                try { const response = await api.updateProduct(product.id, { ...productBody(product), visible }); acceptProduct(response.data.product); showToast(visible ? 'Producto visible' : 'Producto oculto', `${product.name}: cambio guardado en la tienda.`); }
                catch (error) { input.checked = product.visible; failure(error, 'productsStatus'); }
                finally { productWrites.delete(product.id); renderCatalog(); }
            });
            label.append(input, element('span', 'switch-track')); toggle.append(label, element('span', '', product.visible ? 'Visible' : 'Oculto'));
            const edit = element('button', 'icon-button'); edit.type = 'button'; edit.setAttribute('aria-label', 'Editar ' + product.name); edit.append(icon('edit')); edit.disabled = savingProduct || productWrites.has(product.id); edit.addEventListener('click', () => editProduct(product));
            row.append(identity, element('span', 'product-price', money(product.price)), toggle, edit); $('productList').append(row);
        });
    }
    function tagsFromInput() { return [...new Set($('productTags').value.split(',').map(tag => tag.trim()).filter(Boolean))]; }
    function updatePreview() {
        $('previewName').textContent = $('productName').value.trim() || 'Nombre de tu producto'; $('previewCategory').textContent = categoryNames[$('productCategory').value];
        $('previewDescription').textContent = $('productDescription').value.trim() || 'Aquí aparecerá la descripción que hará que tus clientes quieran probarlo.';
        const price = $('productPrice').valueAsNumber; $('previewPrice').textContent = money(Number.isFinite(price) && price >= 0 ? price : 0);
        $('descriptionCount').textContent = `${$('productDescription').value.length} / 280`; $('previewTags').replaceChildren();
        const tags = tagsFromInput(); (tags.length ? tags.slice(0, 8) : ['Ingredientes y etiquetas']).forEach(tag => $('previewTags').append(element('span', '', tag)));
        $('previewImage').hidden = !selectedImage; $('previewImageEmpty').hidden = !!selectedImage;
        if (selectedImage) $('previewImage').src = selectedImage; else $('previewImage').removeAttribute('src');
        const visible = $('productActive').checked, available = $('productAvailable').checked;
        $('previewState').textContent = !visible ? 'Oculto' : available ? 'Visible' : 'No disponible'; $('previewState').className = 'preview-state ' + (visible && available ? 'is-visible' : 'is-hidden');
        $('formAvailabilityLabel').textContent = visible ? 'Visible en el catálogo' : 'Oculto en el catálogo'; $('formStockLabel').textContent = available ? 'Disponible para pedir' : 'No disponible para pedir';
    }
    async function readImage(file) {
        const version = ++imageReadVersion; imageLoading = false; status('imageError');
        if (!file || !['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type) || file.size > 5 * 1024 * 1024) { status('imageError', 'Elige una imagen JPG, PNG, WEBP o AVIF de hasta 5 MB.'); $('productImage').value = ''; return; }
        imageLoading = true; $('imageFileName').textContent = 'Preparando fotografía…';
        try {
            const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
            const image = new Image(); image.src = data; await image.decode(); if (version !== imageReadVersion) return;
            if (image.naturalWidth > 4096 || image.naturalHeight > 4096) throw new Error('La fotografía debe medir como máximo 4096 × 4096 píxeles.');
            selectedImage = data; selectedImageInput = { mimeType: file.type, dataBase64: data.slice(data.indexOf(',') + 1) }; $('imageFileName').textContent = file.name; updatePreview();
        } catch (error) { if (version === imageReadVersion) { status('imageError', error.message || 'No pudimos abrir esa imagen.'); $('imageFileName').textContent = selectedImage ? 'Se conserva la fotografía anterior.' : 'Selecciona otra fotografía.'; } }
        finally { if (version === imageReadVersion) imageLoading = false; }
    }
    function resetForm() {
        imageReadVersion++; imageLoading = false; editingId = null; selectedImage = ''; selectedImageInput = null; $('productForm').reset(); status('imageError'); status('productFormError');
        $('imageFileName').textContent = 'JPG, PNG, WEBP o AVIF · hasta 5 MB'; $('formTitle').textContent = 'Agregar un producto'; $('saveProductLabel').textContent = 'Agregar producto'; $('resetForm').textContent = 'Limpiar';
        ['productName', 'productDescription', 'productTags'].forEach(id => $(id).setCustomValidity('')); updatePreview();
    }
    function editProduct(product) {
        resetForm(); editingId = product.id; selectedImage = product.image.url; selectedImageInput = { id: product.image.id };
        $('productName').value = product.name; $('productDescription').value = product.description; $('productCategory').value = product.category; $('productPrice').value = product.price;
        $('productTags').value = product.tags.join(', '); $('productActive').checked = product.visible; $('productAvailable').checked = product.available;
        $('formTitle').textContent = 'Editar producto'; $('saveProductLabel').textContent = 'Guardar cambios'; $('resetForm').textContent = 'Cancelar edición'; $('imageFileName').textContent = 'Fotografía actual · puedes reemplazarla';
        updatePreview(); $('nuevoProducto').scrollIntoView({ behavior: 'instant', block: 'start' }); $('productName').focus({ preventScroll: true });
    }
    $('productForm').addEventListener('submit', async event => {
        event.preventDefault(); if (savingProduct) return;
        const name = $('productName').value.trim(), description = $('productDescription').value.trim(), tags = tagsFromInput();
        $('productName').setCustomValidity(name.length < 3 ? 'Escribe un nombre de al menos 3 caracteres.' : ''); $('productDescription').setCustomValidity(description.length < 5 ? 'Escribe una descripción de al menos 5 caracteres.' : '');
        $('productTags').setCustomValidity(tags.length > 8 || tags.some(tag => tag.length > 24) ? 'Usa hasta 8 etiquetas de 24 caracteres como máximo.' : '');
        if (!$('productForm').reportValidity()) return;
        if (imageLoading || !selectedImageInput) { status('imageError', imageLoading ? 'Espera a que termine de cargar la fotografía.' : 'Agrega una fotografía para completar el producto.'); return; }
        const id = editingId; if (productWrites.has(id)) return;
        const body = { name, description, tags, price: Number($('productPrice').value), category: $('productCategory').value, visible: $('productActive').checked, available: $('productAvailable').checked, image: selectedImageInput };
        savingProduct = true; productWrites.add(id); status('productFormError'); renderCatalog();
        try { await busyForm($('productForm'), async () => { const response = await (id ? api.updateProduct(id, body) : api.createProduct(body)); acceptProduct(response.data.product); resetForm(); showToast('Producto guardado', `${response.data.product.name}: los cambios ya están en la tienda.`); }); }
        catch (error) { failure(error, 'productFormError'); }
        finally { savingProduct = false; productWrites.delete(id); renderCatalog(); }
    });

    function renderBestSeller() {
        $('bestSeller').replaceChildren();
        if (reportBestSeller === undefined) return;
        if (!reportBestSeller) { $('bestSeller').append(element('p', '', 'Aún no hay ventas vigentes en esta fecha.')); return; }
        const best = reportBestSeller, product = products.find(item => item.id === best.productId);
        if (product) { const image = element('img'); image.src = product.image.url; image.alt = best.name; $('bestSeller').append(image); }
        const details = element('div'); details.append(element('strong', '', best.name), element('span', 'best-count', `${best.quantity} unidades vendidas`)); $('bestSeller').append(details);
    }
    async function loadReport() {
        const version = ++reportVersion, date = $('reportDate').value; status('reportStatus', 'Consultando ventas…');
        ['dailyRevenue', 'dailyInvoices', 'averageSale'].forEach(id => { $(id).textContent = '—'; });
        invoices = []; reportBestSeller = undefined; $('invoiceRows').replaceChildren(); $('salesChart').replaceChildren(); $('bestSeller').replaceChildren();
        $('invoiceTotals').textContent = 'Consultando importes…'; $('invoicesBadge').textContent = 'Consultando…'; $('invoiceSummary').textContent = 'Consultando…';
        try {
            const response = await api.salesReport({ from: date, to: date, groupBy: 'hour' }); if (version !== reportVersion) return;
            const data = response.data, summary = data.summary; invoices = data.documents;
            $('dailyRevenue').textContent = money(summary.netCollected); $('dailyInvoices').textContent = summary.issuedReceiptsCount; $('averageSale').textContent = money(summary.averageValidSale);
            $('invoiceSummary').textContent = `${summary.validSalesCount} ${summary.validSalesCount === 1 ? 'venta vigente' : 'ventas vigentes'}`;
            $('invoicesBadge').textContent = `${invoices.length} ${invoices.length === 1 ? 'documento' : 'documentos'}`;
            $('invoiceTotals').textContent = `Ventas vigentes: ${money(summary.commercialSalesTotal)} · Cobrado: ${money(summary.collectedTotal)} · Reembolsado: ${money(summary.refundedTotal)}`;
            if (!invoices.length) { const row = element('tr'), cell = element('td', 'empty-state', 'No hay boletas emitidas en esta fecha.'); cell.colSpan = 5; row.append(cell); $('invoiceRows').append(row); }
            invoices.forEach(invoice => {
                const row = element('tr'), cancelled = invoice.purchaseStatus === 'cancelled';
                row.append(element('td', '', invoice.number), element('td', '', time(invoice.issuedAt)), element('td', '', money(invoice.total)));
                const state = element('td'); state.append(element('span', 'status ' + (cancelled ? 'status-cancelled' : 'status-paid'), cancelled ? 'Compra anulada' : 'Emitida'));
                const actions = element('td');
                if (currentUser.role === 'administrator') { const cancel = element('button', 'button button-small ' + (cancelled ? 'button-white' : 'button-danger'), cancelled ? 'Ver motivo' : 'Anular compra'); cancel.type = 'button'; cancel.id = 'cancel-' + invoice.id; cancel.addEventListener('click', () => openCancellation(invoice)); actions.append(cancel); }
                else actions.textContent = 'Consulta';
                row.append(state, actions); $('invoiceRows').append(row);
            });
            const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, amount: 0 }));
            data.series.forEach(bucket => { hourly[Number(time(bucket.bucket).slice(0, 2))].amount += bucket.amount; });
            const max = Math.max(1, ...hourly.map(bucket => bucket.amount));
            $('salesChart').setAttribute('aria-label', 'Ventas vigentes por hora: ' + data.series.map(bucket => `${time(bucket.bucket)}, ${money(bucket.amount)}`).join('; '));
            hourly.filter(bucket => bucket.hour >= 10 || bucket.amount > 0).forEach(bucket => {
                const column = element('div', 'chart-column'), track = element('div', 'chart-track'); column.setAttribute('aria-hidden', 'true');
                track.style.setProperty('--bar-height', `${bucket.amount / max * 80}%`); track.title = `${bucket.hour}:00 · ${money(bucket.amount)}`;
                track.append(element('div', 'chart-bar')); column.append(track, element('small', '', `${bucket.hour}:00`)); $('salesChart').append(column);
            });
            reportBestSeller = data.bestSeller; renderBestSeller();
            status('reportStatus');
        } catch (error) { if (version === reportVersion) { $('invoiceTotals').textContent = 'Importes no disponibles.'; $('invoicesBadge').textContent = 'No disponible'; failure(error, 'reportStatus'); } }
    }
    function openCancellation(invoice) {
        cancellationInvoiceId = invoice.id; const cancelled = invoice.purchaseStatus === 'cancelled';
        $('cancelPurchaseForm').reset(); $('cancellationReason').readOnly = cancelled; $('cancellationReason').value = invoice.cancellationReason || '';
        $('confirmCancellation').hidden = cancelled; $('cancellationTitle').textContent = cancelled ? 'Motivo de anulación' : 'Anular compra';
        $('cancellationDescription').textContent = `${invoice.number} · ${money(invoice.total)}. ` + (cancelled ? 'Esta compra ya fue anulada.' : 'Indica el motivo de la solicitud del cliente.'); $('cancellationDialog').showModal();
    }
    $('cancelPurchaseForm').addEventListener('submit', async event => {
        event.preventDefault(); const invoice = invoices.find(item => item.id === cancellationInvoiceId); if (!invoice || invoice.purchaseStatus === 'cancelled' || !$('cancelPurchaseForm').reportValidity()) return;
        try { await busyForm($('cancelPurchaseForm'), () => api.cancelOrder(invoice.orderId, $('cancellationReason').value.trim())); $('cancellationDialog').close(); showToast('Compra anulada', 'El pedido quedó anulado. No se ha procesado un reembolso.'); await Promise.allSettled([loadReport(), loadDispatch()]); }
        catch (error) { showToast('No se pudo anular la compra', errorText(error)); if ([401, 403].includes(error.status)) failure(error, 'reportStatus'); }
    });
    async function loadDispatch() {
        const version = ++dispatchVersion, date = $('reportDate').value; status('dispatchStatus', 'Consultando pedidos…'); $('dispatchEmpty').hidden = true; $('dispatchList').replaceChildren();
        $('dispatchDateLabel').textContent = 'Pedidos del ' + date.split('-').reverse().join('/');
        try {
            const queue = await allPages(api.dispatchOrders, { date, deliveryMethod: $('dispatchMethod').value || undefined }); if (version !== dispatchVersion) return;
            $('dispatchCount').textContent = `${queue.length} ${queue.length === 1 ? 'pedido pagado' : 'pedidos pagados'}`; $('dispatchEmpty').hidden = queue.length > 0;
            queue.forEach((order, index) => {
                const row = element('article', 'dispatch-row'), details = element('div'), destination = element('div', 'dispatch-destination');
                details.append(element('h3', '', order.number + ' · ' + time(order.receivedAt)), element('p', '', order.customer.name));
                destination.append(element('span', 'status status-paid', order.deliveryMethod === 'delivery' ? 'Delivery · Pagado' : 'Retiro · Pagado'), element('p', '', order.destinationSummary));
                const obtain = element('button', 'button button-white button-small', 'Obtener orden'); obtain.type = 'button'; obtain.id = 'dispatch-' + order.orderId;
                obtain.addEventListener('click', () => openDispatch(order, obtain)); row.append(element('span', 'queue-position', String(index + 1)), details, destination, obtain); $('dispatchList').append(row);
            });
            status('dispatchStatus');
        } catch (error) { if (version === dispatchVersion) failure(error, 'dispatchStatus'); }
    }
    function renderDispatchSheet(order) {
        const sheet = $('dispatchSheet'); sheet.replaceChildren(element('h3', '', 'Pedido ' + order.number)); const details = element('dl');
        for (const [label, value] of [['Recepción', time(order.receivedAt)], ['Cliente', order.customer.name], ['Contacto', order.customer.phone], ['Entrega', order.delivery.method === 'delivery' ? 'Delivery' : 'Retiro en local'], ['Destino', order.delivery.destinationSummary], ['Indicaciones', order.delivery.notes || 'Sin indicaciones'], ['Pago', 'Confirmado']]) details.append(element('dt', '', label), element('dd', '', value));
        const table = element('table'), head = element('thead'), headings = element('tr'), body = element('tbody');
        ['Cantidad', 'Producto'].forEach(title => { const cell = element('th', '', title); cell.scope = 'col'; headings.append(cell); }); head.append(headings);
        order.items.forEach(item => { const row = element('tr'); row.append(element('td', '', item.quantity), element('td', '', item.name)); body.append(row); });
        table.append(head, body); sheet.append(details, table, element('p', 'dialog-note', 'Preparar por orden de recepción.'));
    }
    async function openDispatch(order, button) {
        button.disabled = true;
        try { const response = await api.dispatchNote(order.orderId); dispatchOrderId = order.orderId; renderDispatchSheet(response.data); $('dispatchDialog').showModal(); }
        catch (error) { showToast('Orden no disponible', errorText(error)); await loadDispatch(); }
        finally { button.disabled = false; }
    }
    $('printDispatch').addEventListener('click', async () => {
        try { await busyForm($('dispatchDialog'), async () => { const response = await api.dispatchNote(dispatchOrderId); renderDispatchSheet(response.data); document.body.classList.add('printing-dispatch'); window.print(); }); }
        catch (error) { document.body.classList.remove('printing-dispatch'); $('dispatchDialog').close(); showToast('Orden no disponible', errorText(error)); await loadDispatch(); }
    });
    window.addEventListener('afterprint', () => document.body.classList.remove('printing-dispatch'));
    $('dispatchDialog').addEventListener('close', () => { document.body.classList.remove('printing-dispatch'); $('dispatch-' + dispatchOrderId)?.focus({ preventScroll: true }); });

    function updateUserStateLabel() { $('userActiveLabel').textContent = $('userActive').checked ? 'Acceso habilitado al completar la activación' : 'Acceso desactivado'; }
    function resetUserForm() {
        editingUserId = null; $('userForm').reset(); status('userFormError'); $('userName').setCustomValidity(''); $('userEmail').setCustomValidity('');
        $('userFormTitle').textContent = 'Crear usuario'; $('saveUser').textContent = 'Crear usuario'; $('resetUserForm').textContent = 'Limpiar'; updateUserStateLabel();
    }
    async function loadUsers() {
        const version = ++usersVersion; status('usersStatus', 'Consultando equipo…');
        try { const data = await allPages(api.users); if (version !== usersVersion) return; users = data; renderUsers(); status('usersStatus'); }
        catch (error) { if (version === usersVersion) { users = []; renderUsers(); $('usersEmpty').hidden = true; failure(error, 'usersStatus'); } }
    }
    function userBody(user) { return { name: user.name, email: user.email, role: user.role, active: user.active }; }
    function acceptUser(user) { const index = users.findIndex(item => item.id === user.id); if (index < 0) users.push(user); else users[index] = user; renderUsers(); }
    function renderUsers() {
        const search = normalize($('userSearch').value.trim()), role = $('userRoleFilter').value;
        const matching = users.filter(user => (!role || user.role === role) && (!search || normalize(user.name + ' ' + user.email).includes(search)));
        $('usersCount').textContent = `${users.length} usuarios`; $('usersSummary').textContent = `${matching.length} de ${users.length} cuentas`; $('usersEmpty').hidden = matching.length > 0; $('userList').replaceChildren();
        matching.forEach(user => {
            const row = element('article', 'user-row'), identity = element('div', 'user-identity'), badges = element('div', 'user-badges'), actions = element('div', 'user-actions');
            const title = element('h4', '', user.name); title.id = 'user-title-' + user.id; row.setAttribute('aria-labelledby', title.id);
            const ready = user.activationStatus === 'ready' && user.emailVerified;
            badges.append(element('span', 'small-pill', roleNames[user.role]), element('span', 'status ' + (user.active && ready ? 'status-paid' : 'status-pending'), !user.active ? 'Inactivo' : ready ? 'Activo' : 'Pendiente de activación')); identity.append(title, element('p', '', user.email), badges);
            const edit = element('button', 'button button-small button-white', 'Editar'); edit.type = 'button'; edit.setAttribute('aria-label', 'Editar usuario ' + user.name); edit.disabled = savingUser || userWrites.has(user.id);
            edit.addEventListener('click', () => { resetUserForm(); editingUserId = user.id; $('userName').value = user.name; $('userEmail').value = user.email; $('userRole').value = user.role; $('userActive').checked = user.active; $('userFormTitle').textContent = 'Editar usuario'; $('saveUser').textContent = 'Guardar cambios'; $('resetUserForm').textContent = 'Cancelar edición'; updateUserStateLabel(); $('userForm').scrollIntoView({ behavior: 'instant', block: 'start' }); $('userName').focus({ preventScroll: true }); });
            const toggle = element('button', 'button button-small button-white', user.active ? 'Desactivar' : 'Activar'); toggle.type = 'button'; toggle.setAttribute('aria-label', (user.active ? 'Desactivar usuario ' : 'Activar usuario ') + user.name); toggle.disabled = savingUser || userWrites.has(user.id);
            toggle.addEventListener('click', async () => {
                userWrites.add(user.id); toggle.disabled = true; status('usersStatus');
                try { const response = await api.updateUser(user.id, { ...userBody(user), active: !user.active }); acceptUser(response.data.user); showToast('Estado guardado', 'La cuenta del equipo se actualizó en MongoDB.'); if (user.id === currentUser.id) await checkSession(); }
                catch (error) { failure(error, 'usersStatus'); }
                finally { userWrites.delete(user.id); renderUsers(); }
            });
            actions.append(edit, toggle); row.append(identity, actions); $('userList').append(row);
        });
    }
    $('userForm').addEventListener('submit', async event => {
        event.preventDefault(); if (savingUser || !$('userForm').reportValidity()) return;
        const id = editingUserId, body = { name: $('userName').value.trim(), email: $('userEmail').value.trim().toLowerCase(), role: $('userRole').value, active: $('userActive').checked };
        if (userWrites.has(id)) return;
        savingUser = true; userWrites.add(id); status('userFormError'); renderUsers();
        try { await busyForm($('userForm'), async () => { const response = await (id ? api.updateUser(id, body) : api.createUser(body)); acceptUser(response.data.user); resetUserForm(); showToast('Cuenta guardada', response.data.user.activationStatus === 'ready' ? 'Los cambios están guardados.' : 'La cuenta quedó pendiente de activación.'); if (id === currentUser.id) await checkSession(); }); }
        catch (error) { failure(error, 'userFormError'); }
        finally { savingUser = false; userWrites.delete(id); renderUsers(); }
    });

    $('adminLogin').addEventListener('submit', async event => {
        event.preventDefault();
        try { await busyForm($('adminLogin'), () => api.login({ email: $('adminEmail').value.trim(), password: $('adminPassword').value })); $('adminPassword').value = ''; await checkSession(); }
        catch (error) { $('accessStatus').textContent = errorText(error); }
    });
    $('accessRetry').addEventListener('click', checkSession); $('accessLogout').addEventListener('click', logout); $('adminLogout').addEventListener('click', logout); $('refreshAdmin').addEventListener('click', checkSession);
    $('reportDate').value = today;
    function changeDate() {
        if (!$('reportDate').value) $('reportDate').value = today;
        $('reportDateLabel').textContent = $('reportDate').value.split('-').reverse().join('/');
        if (['administrator', 'owner'].includes(currentUser?.role)) loadReport(); if (['administrator', 'dispatch'].includes(currentUser?.role)) loadDispatch();
    }
    $('reportDate').addEventListener('change', changeDate); $('todayButton').addEventListener('click', () => { $('reportDate').value = today; changeDate(); }); $('dispatchMethod').addEventListener('change', loadDispatch);
    $('closeToast').addEventListener('click', () => { $('adminToast').hidden = true; });
    $('productSearch').addEventListener('input', renderCatalog); ['categoryFilter', 'visibilityFilter'].forEach(id => $(id).addEventListener('change', renderCatalog));
    $('reviewInactive').addEventListener('click', () => { $('productSearch').value = ''; $('categoryFilter').value = ''; $('visibilityFilter').value = 'inactive'; renderCatalog(); $('catalogoAdmin').scrollIntoView({ behavior: 'instant' }); });
    $('productForm').addEventListener('input', event => { event.target.setCustomValidity?.(''); status('productFormError'); updatePreview(); }); $('productForm').addEventListener('change', updatePreview);
    $('resetForm').addEventListener('click', resetForm); $('chooseImage').addEventListener('click', () => $('productImage').click()); $('productImage').addEventListener('change', event => { if (event.target.files[0]) readImage(event.target.files[0]); });
    ['dragenter', 'dragover'].forEach(type => $('imageDropzone').addEventListener(type, event => { event.preventDefault(); if (!savingProduct) $('imageDropzone').classList.add('is-dragging'); }));
    ['dragleave', 'drop'].forEach(type => $('imageDropzone').addEventListener(type, event => { event.preventDefault(); $('imageDropzone').classList.remove('is-dragging'); })); $('imageDropzone').addEventListener('drop', event => { if (!savingProduct && event.dataTransfer.files[0]) readImage(event.dataTransfer.files[0]); });
    document.querySelectorAll('[data-tag]').forEach(button => button.addEventListener('click', () => { const tags = tagsFromInput(); if (tags.length < 8 && !tags.some(tag => normalize(tag) === normalize(button.dataset.tag))) tags.push(button.dataset.tag); $('productTags').value = tags.join(', '); $('productTags').setCustomValidity(''); updatePreview(); }));
    $('userSearch').addEventListener('input', renderUsers); $('userRoleFilter').addEventListener('change', renderUsers); $('userActive').addEventListener('change', updateUserStateLabel); $('resetUserForm').addEventListener('click', resetUserForm); $('userForm').addEventListener('input', () => status('userFormError'));
    document.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click', () => $(button.dataset.closeDialog).close()));
    document.querySelectorAll('.side-nav a').forEach(link => link.addEventListener('click', () => { document.querySelectorAll('.side-nav a').forEach(item => { item.classList.toggle('is-current', item === link); if (item === link) item.setAttribute('aria-current', 'location'); else item.removeAttribute('aria-current'); }); }));
    updatePreview(); updateUserStateLabel(); checkSession();
})();
