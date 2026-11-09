// Muestra las ventas de la caja del usuario y permite solicitar sus boletas.
(() => {
    'use strict';
    const $ = id => document.getElementById(id), api = window.SandwichApi;
    const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const money = value => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(value);
    const time = value => new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
    let currentUser = null, page = 1, meta = null, loadVersion = 0, checking = null;
    const receiptKeys = new Map();
    function node(tag, className, text) { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; }
    function message(text = '', tone = 'notice') { $('cashierStatus').textContent = text; $('cashierStatus').dataset.tone = tone; $('cashierStatus').hidden = !text; }
    function clearData() {
        $('cashierRows').replaceChildren(); $('cashierTableWrap').hidden = true; $('cashierEmpty').hidden = true; $('cashierCancellationNote').hidden = true;
        for (const id of ['cashierCollected','cashierSalesCount','cashierPendingCount','cashierIssuedCount']) $(id).textContent = '—';
        $('cashierPrevious').disabled = true; $('cashierNext').disabled = true; meta = null;
    }
    // Oculta los movimientos hasta comprobar el acceso del cajero.
    function lock(text, { login = false, retry = false, logout = Boolean(currentUser) } = {}) {
        loadVersion++; clearData(); message(); $('cashierShell').hidden = true; $('cashierShell').inert = true;
        $('cashierAccess').hidden = false; $('cashierAccessStatus').textContent = text; $('cashierLogin').hidden = !login;
        $('cashierAccessRetry').hidden = !retry; $('cashierAccessLogout').hidden = !logout;
    }
    function busy(value) {
        for (const id of ['cashierDate','cashierToday','cashierRefresh']) $(id).disabled = value;
        $('ventasCaja').setAttribute('aria-busy', String(value));
        $('cashierPrevious').disabled = value || !meta || meta.page <= 1;
        $('cashierNext').disabled = value || !meta || meta.page >= meta.totalPages;
    }
    function receiptLink(value) { if(typeof value==='string' && /^\/documents\/receipts\/[a-f\d]{24}$/i.test(value)) return value;try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; } catch { return null; } }
    // Crea una fila con el pago, la venta y el estado de su boleta.
    function renderSale(sale) {
        const row = node('tr'), identity = node('td');
        identity.append(node('strong', '', sale.number), node('small', '', `${time(sale.confirmedAt)}${sale.order.number ? ' · ' + sale.order.number : ''}`));
        const payment = node('td'); payment.append(node('span', 'status ' + (sale.payment.status === 'approved' ? 'status-paid' : 'status-pending'), sale.payment.status === 'approved' ? 'Aprobado' : 'Sin aprobación comprobada'));
        if (sale.order.status === 'cancelled') payment.append(node('small', 'cashier-order-cancelled', 'Compra anulada'));
        const amount = node('td', 'cashier-total', money(sale.total)), receipt = node('td'), action = node('td');
        if (sale.receipt) {
            receipt.append(node('span', 'status status-paid', 'Emitida'), node('small', '', sale.receipt.number));
            receipt.append(node('small', '', sale.receipt.emailStatus === 'sent' ? 'Correo enviado' : 'Correo pendiente'));
            const url = receiptLink(sale.receipt.documentUrl);
            if (url) { const link = node('a', 'button button-white button-small', 'Ver boleta'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.setAttribute('aria-label', `Ver boleta de ${sale.number}`); action.append(link); }
            else action.append(node('small', '', 'Documento no disponible'));
        } else {
            receipt.append(node('span', 'status status-pending', 'Pendiente'));
            if (sale.canRequestReceipt) {
                const button = node('button', 'button button-primary button-small', 'Solicitar boleta'); button.type = 'button'; button.setAttribute('aria-label', `Solicitar boleta de ${sale.number}`);
                button.addEventListener('click', () => requestReceipt(sale, button)); action.append(button);
            } else action.append(node('small', '', 'Requiere pago aprobado'));
        }
        row.append(identity, payment, amount, receipt, action); $('cashierRows').append(row);
    }
    function render(data, pagination) {
        meta = pagination;
        const active = data.registers.filter(register => register.active);
        $('cashierRegisterName').textContent = active.length ? active.map(register => register.name).join(' · ') : 'Sin caja activa asignada';
        $('cashierRegisterDescription').textContent = active.length ? 'Los pagos aprobados generan su comprobante de prueba automáticamente.' : 'Puedes consultar tus ventas anteriores. Solicita al administrador revisar la asignación de tu caja.';
        $('cashierRegisterState').textContent = active.length ? 'Caja activa' : 'Revisar asignación'; $('cashierRegisterState').className = 'status ' + (active.length ? 'status-paid' : 'status-pending');
        $('cashierCollected').textContent = money(data.summary.collectedTotal); $('cashierSalesCount').textContent = data.summary.salesCount;
        $('cashierPendingCount').textContent = data.summary.pendingReceiptsCount; $('cashierIssuedCount').textContent = data.summary.issuedReceiptsCount;
        $('cashierCancellationNote').hidden = !data.summary.cancelledSalesCount;
        data.sales.forEach(renderSale); $('cashierTableWrap').hidden = !data.sales.length; $('cashierEmpty').hidden = data.sales.length > 0;
        $('cashierResultCount').textContent = `${pagination.total} ${pagination.total === 1 ? 'venta' : 'ventas'}`;
        const first = pagination.total ? (pagination.page - 1) * pagination.limit + 1 : 0;
        $('cashierPageLabel').textContent = pagination.total ? `${first}–${Math.min(pagination.page * pagination.limit, pagination.total)} de ${pagination.total} ventas` : 'Sin movimientos para mostrar';
    }
    // Consulta las ventas de la fecha elegida y actualiza el resumen de caja.
    async function load(afterMessage = '') {
        const version = ++loadVersion; clearData(); busy(true); message('Consultando los movimientos de tu caja…');
        $('cashierResultCount').textContent = 'Consultando…'; $('cashierPageLabel').textContent = 'Consultando movimientos…';
        try {
            const response = await api.cashRegister({ date: $('cashierDate').value, page, limit: 20 });
            if (version !== loadVersion) return;
            if (page > 1 && page > response.meta.totalPages) { page = Math.max(1, response.meta.totalPages); return load(afterMessage); }
            render(response.data, response.meta); message(afterMessage, afterMessage ? 'success' : 'notice');
        } catch (error) {
            if (version !== loadVersion) return;
            if ([401,403].includes(error.status)) lock('Tu sesión o tus permisos cambiaron. Vuelve a comprobar el acceso.', { retry: true, logout: true });
            else { message(error.message); $('cashierResultCount').textContent = 'Consulta pendiente'; $('cashierPageLabel').textContent = 'Pulsa Actualizar para volver a intentar.'; }
        } finally { if (version === loadVersion) busy(false); }
    }
    // Reutiliza la misma solicitud al reintentar la emisión de una boleta.
    async function requestReceipt(sale, button) {
        const owner = currentUser?.id, date = $('cashierDate').value;
        if (!receiptKeys.has(sale.id)) receiptKeys.set(sale.id, api.newKey());
        button.disabled = true; button.textContent = 'Solicitando…'; message();
        try {
            const response = await api.issueReceipt(sale.id, receiptKeys.get(sale.id));
            if (currentUser?.id !== owner || $('cashierDate').value !== date) return;
            const waiting = response.data.job?.status === 'waiting_configuration';
            await load(response.data.receipt ? 'La boleta ya está emitida y disponible en la venta.' : waiting ? 'Solicitud registrada. La emisión está en espera de habilitación.' : 'Solicitud de boleta registrada. El documento aparecerá cuando termine la emisión.');
        } catch (error) {
            if (currentUser?.id !== owner || $('cashierDate').value !== date) return;
            if ([401,403].includes(error.status)) lock('Tu sesión o tus permisos cambiaron. Vuelve a comprobar el acceso.', { retry: true, logout: true });
            else { message(error.message); button.disabled = false; button.textContent = 'Reintentar solicitud'; }
        }
    }
    // Comprueba que la cuenta tenga acceso a caja antes de cargar sus movimientos.
    function checkSession() {
        if (checking) return checking;
        checking = (async () => {
            lock('Comprobando tu sesión…');
            try {
                const session = await api.session(); currentUser = session.user;
                if (!session.authenticated) { currentUser = null; lock('Inicia sesión con tu cuenta de cajero virtual.', { login: true }); return; }
                if (currentUser.role !== 'cashier') { lock('Este espacio está reservado al cajero virtual. Puedes volver a la tienda con tu cuenta actual.', { logout: true }); return; }
                $('cashierName').textContent = currentUser.name; $('cashierAccess').hidden = true; $('cashierShell').hidden = false; $('cashierShell').inert = false;
                await load();
            } catch (error) { lock(error.message, { retry: true }); }
        })().finally(() => { checking = null; });
        return checking;
    }
    // Cierra la sesión del cajero y vuelve a comprobar el acceso.
    async function logout() {
        try { await api.logout(); currentUser = null; receiptKeys.clear(); await checkSession(); }
        catch (error) { if ($('cashierShell').hidden) $('cashierAccessStatus').textContent = error.message; else message(error.message); }
    }
    $('cashierLogin').addEventListener('submit', async event => {
        event.preventDefault(); const button = event.currentTarget.querySelector('button'); button.disabled = true;
        try { await api.login({ email: $('cashierEmail').value.trim(), password: $('cashierPassword').value }); $('cashierPassword').value = ''; await checkSession(); }
        catch (error) { $('cashierAccessStatus').textContent = error.message; }
        finally { button.disabled = false; }
    });
    $('cashierDate').value = today();
    $('cashierDate').addEventListener('change', () => { if ($('cashierDate').reportValidity()) { page = 1; load(); } });
    $('cashierToday').addEventListener('click', () => { $('cashierDate').value = today(); page = 1; load(); });
    $('cashierRefresh').addEventListener('click', () => load());
    $('cashierPrevious').addEventListener('click', () => { if (meta?.page > 1) { page--; load(); } });
    $('cashierNext').addEventListener('click', () => { if (meta && page < meta.totalPages) { page++; load(); } });
    $('cashierLogout').addEventListener('click', logout); $('cashierAccessLogout').addEventListener('click', logout); $('cashierAccessRetry').addEventListener('click', checkSession);
    document.querySelectorAll('.cashier-sidebar .nav-item').forEach(link => link.addEventListener('click', () => { document.querySelectorAll('.cashier-sidebar .nav-item').forEach(item => { item.classList.toggle('is-current', item === link); if (item === link) item.setAttribute('aria-current','location'); else item.removeAttribute('aria-current'); }); }));
    window.addEventListener('focus', () => { if (!document.hidden) checkSession(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkSession(); });
    checkSession();
})();
