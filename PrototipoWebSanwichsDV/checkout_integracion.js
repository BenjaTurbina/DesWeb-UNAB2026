/* Cotización oficial → confirmación → pedido idempotente → pago alojado. */
(() => {
    'use strict';
    const $ = id => document.getElementById(id), form = $('checkoutForm');
    if (!form) return;
    const api = window.SandwichApi, items = window.SandwichCart.read();
    const money = value => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(value);
    const storageKey = 'sandwichdv.checkoutFlow';
    let quote = null, busy = false, flow = null, branches = [];
    try { flow = JSON.parse(sessionStorage.getItem(storageKey)); } catch { /* Sin estado persistido. */ }
    const objectId = value => /^[a-f\d]{24}$/i.test(value || '');
    const uuid = value => /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value || '');
    if (!flow || !['creating_order','payment'].includes(flow.stage) || !objectId(flow.userId) || !objectId(flow.quoteId) || !uuid(flow.orderKey) || !uuid(flow.paymentKey) || (flow.stage === 'payment' && !objectId(flow.orderId))) flow = null;
    function save() { try { if (flow) sessionStorage.setItem(storageKey, JSON.stringify(flow)); else sessionStorage.removeItem(storageKey); } catch { /* Los reintentos en esta página conservan las claves en memoria. */ } }
    function announce(text) { $('checkoutStatus').textContent = text; $('checkoutStatus').hidden = false; }
    function resetQuote() {
        if (flow) return;
        quote = null; $('checkoutSubmit').textContent = 'Consultar total';
    }
    function renderOfficial(data) {
        $('checkoutItems').replaceChildren();
        for (const line of data.items) {
            const row = document.createElement('li'); row.className = 'checkout-item';
            const original = items.find(item => item.productId === line.productId);
            if (original?.image) { const image = document.createElement('img'); image.className = 'checkout-item-image'; image.src = original.image; image.alt = line.name; row.append(image); }
            const detail = document.createElement('div'), title = document.createElement('h3'), count = document.createElement('p'), amount = document.createElement('strong');
            title.textContent = line.name; count.textContent = `${line.quantity} × ${money(line.unitPrice)}`; amount.textContent = money(line.lineTotal);
            detail.append(title, count, amount); row.append(detail); $('checkoutItems').append(row);
        }
        $('checkoutSubtotal').textContent = money(data.subtotal);
        $('checkoutTotal').textContent = money(data.total); $('checkoutTotalLabel').textContent = 'Total confirmado';
        $('checkoutDiscount').textContent = '− ' + money(data.discount); $('checkoutDiscountRow').hidden = !data.discount;
        $('checkoutShipping').textContent = money(data.delivery.fee || 0);
    }
    async function signature(value) {
        const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
        return [...new Uint8Array(data)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }
    function input() {
        const mapped = new Map();
        for (const item of items) {
            if (!item.productId) throw new Error('Actualiza tu carrito desde la carta para identificar los productos.');
            const quantity = item.quantity * (item.unitsPerItem || 1);
            const current = mapped.get(item.productId);
            if (current && current.promotionId !== item.promotionId) throw new Error('Elige el producto normal o su promoción antes de continuar.');
            mapped.set(item.productId, { productId: item.productId, quantity: quantity + (current?.quantity || 0), ...(item.promotionId ? { promotionId: item.promotionId } : {}) });
        }
        const data = { items: [...mapped.values()], deliveryMethod: form.elements.deliveryMethod.value };
        if (data.deliveryMethod === 'pickup') {
            const branch = branches.find(branch => (branch.slug || branch.id) === $('pickupBranch').value);
            if (!branch) throw new Error('Selecciona una sucursal disponible para retiro.');
            data.branchId = branch.id;
        } else {
            data.addressSource = form.elements.deliveryAddressMode.value === 'custom' ? 'custom' : 'account';
            if (data.addressSource === 'custom') {
                const address = { street: $('deliveryAddress').value.trim(), commune: $('deliveryCommune').value.trim(), province: $('deliveryProvince').value.trim(), region: $('deliveryRegion').value.trim() };
                if ($('deliveryApartment').value.trim()) address.apartment = $('deliveryApartment').value.trim();
                if ($('deliveryNotes').value.trim()) address.notes = $('deliveryNotes').value.trim();
                data.deliveryAddress = address;
            }
        }
        return data;
    }
    async function submit() {
        if (busy) return; busy = true; $('checkoutSubmit').disabled = true;
        try {
            const session = await api.session();
            if (!session.authenticated || session.user.role !== 'client') throw new Error('Necesitas una cuenta de cliente habilitada para comprar.');
            if (flow && flow.userId !== session.user.id) { flow = null; save(); }
            if (!flow) {
                const data = input(), digest = await signature(data);
                if (!quote || quote.signature !== digest || new Date(quote.expiresAt) <= new Date()) {
                    const response = await api.quote(data); quote = { ...response.data, signature: digest };
                    renderOfficial(quote); $('checkoutSubmit').textContent = 'Confirmar pedido e ir a Webpay';
                    announce('Revisa el total calculado por el servidor y confirma tu pedido. La cotización es válida durante 10 minutos.'); return;
                }
                flow = { stage: 'creating_order', userId: session.user.id, quoteId: quote.quoteId, orderKey: api.newKey(), paymentKey: api.newKey() }; save();
            }
            if (!flow.orderId) {
                const response = await api.createOrder(flow.quoteId, flow.orderKey);
                flow.orderId = response.data.order.id; flow.stage = 'payment'; save();
            }
            const order = (await api.order(flow.orderId)).data;
            renderOfficial({ ...order.totals, items: order.items, delivery: order.delivery });
            if (order.status === 'payment_confirmed') { flow = null; save(); announce('El servidor confirmó el pago de este pedido.'); $('checkoutSubmit').hidden = true; return; }
            if (order.status === 'cancelled') { flow = null; quote = null; save(); $('checkoutSubmit').textContent = 'Consultar total'; throw new Error('El pedido fue anulado o venció su plazo. Vuelve a consultar el total para crear otro.'); }
            const response = await api.startPayment(flow.orderId, form.elements.paymentMethod.value, flow.paymentKey);
            if (response.data.action?.type !== 'redirect' || !response.data.action.url) { announce('El intento de pago sigue pendiente de comprobación. Puedes reintentar con este mismo pedido.'); return; }
            const destination = new URL(response.data.action.url, location.origin);
            if (destination.origin !== location.origin || !destination.pathname.startsWith('/integrations/webpay/')) throw new Error('El servidor no devolvió una continuación de Webpay autorizada.');
            location.assign(destination.href);
        } catch (error) {
            if (['QUOTE_EXPIRED','QUOTE_CHANGED','PRODUCT_UNAVAILABLE','OUT_OF_STOCK','RESOURCE_NOT_FOUND'].includes(error.code) && !flow?.orderId) { flow = null; quote = null; save(); }
            announce(error.message + (flow?.orderId ? ' El pedido se conserva para reintentar sin duplicarlo.' : ''));
        } finally {
            busy = false; $('checkoutSubmit').disabled = false;
            if (flow) $('checkoutSubmit').textContent = 'Reintentar pago del pedido';
        }
    }
    window.SandwichCheckout = Object.freeze({ submit, get pending() { return Boolean(flow); } });
    document.addEventListener('auth:session-changed', async () => {
        quote = null;
        try { const session = await api.session(); if (flow && flow.userId !== session.user?.id) { flow = null; save(); } }
        catch { /* La siguiente acción vuelve a comprobar identidad en el servidor. */ }
        $('checkoutSubmit').textContent = flow ? 'Retomar pago del pedido' : 'Consultar total';
    });
    form.addEventListener('input', resetQuote); form.addEventListener('change', resetQuote);
    function paymentView() { $('cardFields').hidden = true; $('cardFields').disabled = true; $('webpayInfo').hidden = false; }
    form.querySelectorAll('[name="paymentMethod"]').forEach(control => control.addEventListener('change', paymentView));
    paymentView(); $('checkoutSubmit').textContent = flow ? 'Retomar pago del pedido' : 'Consultar total';
    api.catalogContext().then(response => {
        branches = response.data.branches.filter(branch => branch.pickupEnabled);
        const selected = $('pickupBranch').value; $('pickupBranch').replaceChildren(new Option('Selecciona una sucursal', ''));
        for (const branch of branches) $('pickupBranch').append(new Option(branch.name, branch.slug || branch.id));
        $('pickupBranch').value = selected;
    }).catch(() => announce('No se pudieron consultar las sucursales. Vuelve a cargar la página.'));
    $('pickupBranch').addEventListener('change', () => {
        const branch = branches.find(branch => (branch.slug || branch.id) === $('pickupBranch').value);
        if (branch) $('pickupBranchInfo').textContent = `${branch.address.street}, ${branch.address.commune}.`;
    });
})();
