// Consulta el total en el servidor, guarda el pedido y continúa el pago con el proveedor.
(() => {
    'use strict';
    const $ = id => document.getElementById(id), form = $('checkoutForm');
    if (!form) return;
    const api = window.SandwichApi, items = window.SandwichCart.read();
    const money = value => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(value);
    const storageKey = 'sandwichdv.checkoutFlow';
    const previousKey = 'sandwichdv.checkoutPreviousFlow',cartSignature=window.SandwichCart.signature(items);
    let quote = null, busy = false, flow = null, previousFlow = null, branches = [];
    const deliveryPoint=window.SandwichLocation.mount($('deliveryLocation'),{prefix:'delivery-point',kind:'checkout',required:true,getAddress:()=>({street:$('deliveryAddress').value.trim(),commune:$('deliveryCommune').value.trim(),province:$('deliveryProvince').value.trim(),region:$('deliveryRegion').value.trim()})});
    window.SandwichDeliveryPoint=deliveryPoint;
    for(const id of ['deliveryAddress','deliveryCommune','deliveryProvince','deliveryRegion']) $(id).addEventListener('input',()=>deliveryPoint.invalidate());
    try { flow = JSON.parse(sessionStorage.getItem(storageKey)); } catch { /* Sin estado persistido. */ }
    const objectId = value => /^[a-f\d]{24}$/i.test(value || '');
    const uuid = value => /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value || '');
    if (!flow || !['creating_order','payment'].includes(flow.stage) || !objectId(flow.userId) || !objectId(flow.quoteId) || !uuid(flow.orderKey) || !uuid(flow.paymentKey) || (flow.stage === 'payment' && !objectId(flow.orderId))) flow = null;
    try { const saved=JSON.parse(sessionStorage.getItem(previousKey));if(objectId(saved?.userId) && objectId(saved?.orderId)) previousFlow=saved; } catch { /* Sin pedido anterior. */ }
    function save() { try { if (flow) sessionStorage.setItem(storageKey, JSON.stringify(flow)); else sessionStorage.removeItem(storageKey); } catch { /* Los reintentos en esta página conservan las claves en memoria. */ } }
    // Separa el pedido anterior cuando el carrito tiene cambios.
    function separatePrevious() {
        previousFlow=flow;flow=null;quote=null;
        try {sessionStorage.setItem(previousKey,JSON.stringify(previousFlow));} catch { /* Conservar en memoria. */ }
        save();$('checkoutSubmit').textContent='Consultar total';
        announce('El carrito cambió. Consulta el total actualizado para crear un nuevo pedido. El pedido anterior conserva su estado.');
    }
    if(flow && (flow.cartSignature ? flow.cartSignature!==cartSignature : !flow.orderId)) separatePrevious();
    function announce(text) { $('checkoutStatus').textContent = text; $('checkoutStatus').hidden = false; }
    function hideTracking() { const panel=$('checkoutOrderSummary');if(panel) panel.hidden=true; }
    // Completa el resumen del pedido con el estado de pago recibido.
    function renderTracking(order,warnings,previous) {
        const panel=$('checkoutOrderSummary');if(panel) panel.hidden=false;
        const fields={
            checkoutOrderNumber:order.number,
            checkoutOrderState:order.status==='payment_confirmed'?'Pago confirmado':order.status==='cancelled'?'Pedido anulado':'Pendiente de pago',
            checkoutPaymentState:order.payment?.status==='pending_confirmation'?'Pago pendiente de comprobación':order.payment?.status==='approved'?'Pago aprobado':'Pago aún no confirmado',
            checkoutSummaryWarning:[previous?'Este pedido anterior se conserva por separado del carrito actual.':'',...warnings.map(warning=>warning.message)].filter(Boolean).join(' ')
        };
        for(const [id,text] of Object.entries(fields)) {const element=$(id);if(element) element.textContent=text;}
    }
    function resetQuote() {
        if (flow) return;
        $('deliveryCoverageInfo').textContent = ''; $('deliveryCoverageInfo').hidden = true;
        quote = null; $('checkoutSubmit').textContent = 'Consultar total';
    }
    function renderOfficial(data) {
        $('checkoutItems').replaceChildren();
        const quantity=data.items.reduce((sum,line)=>sum+line.quantity,0);
        $('checkoutItemCount').textContent=`${quantity} ${quantity===1?'producto':'productos'}`;
        $('checkoutEmpty').hidden=data.items.length>0;$('checkoutTotals').hidden=!data.items.length;
        for (const line of data.items) {
            const row = document.createElement('li'); row.className = 'checkout-item';
            const original = items.find(item => item.productId === line.productId);
            const imageUrl=Object.hasOwn(line,'imageUrl')?line.imageUrl:original?.image;
            if (imageUrl) { const image = document.createElement('img'); image.className = 'checkout-item-image'; image.src = imageUrl; image.alt = line.name; row.append(image); }
            const detail = document.createElement('div'), title = document.createElement('h3'), count = document.createElement('p'), amount = document.createElement('strong');
            title.textContent = line.name; count.textContent = `${line.quantity} × ${money(line.unitPrice)}`; amount.textContent = money(line.lineTotal);
            detail.append(title, count, amount); row.append(detail); $('checkoutItems').append(row);
        }
        $('checkoutSubtotal').textContent = money(data.subtotal);
        $('checkoutTotal').textContent = money(data.total); $('checkoutTotalLabel').textContent = 'Total confirmado';
        $('checkoutDiscount').textContent = '− ' + money(data.discount); $('checkoutDiscountRow').hidden = !data.discount;
        $('checkoutShipping').textContent = money(data.delivery.fee || 0);
        $('deliveryCoverageInfo').hidden=data.delivery.method!=='delivery';
        $('deliveryCoverageInfo').textContent=data.delivery.method==='delivery'?`${data.delivery.branchName}: ${data.delivery.distanceKm.toLocaleString('es-CL',{maximumFractionDigits:3})} km en línea recta. Dirección dentro de cobertura; delivery sin costo.`:'';
    }
    async function signature(value) {
        const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
        return [...new Uint8Array(data)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }
    // Agrupa productos y cantidades con la sucursal y la dirección elegidas.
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
            const branch=branches.find(branch=>branch.id===$('deliveryBranch').value && branch.deliveryEnabled);
            if(!branch) throw new Error('Selecciona el local que preparará el delivery.');
            data.branchId=branch.id;
            data.addressSource = form.elements.deliveryAddressMode.value === 'custom' ? 'custom' : 'account';
            if (data.addressSource === 'custom') {
                const address = { street: $('deliveryAddress').value.trim(), commune: $('deliveryCommune').value.trim(), province: $('deliveryProvince').value.trim(), region: $('deliveryRegion').value.trim() };
                if ($('deliveryApartment').value.trim()) address.apartment = $('deliveryApartment').value.trim();
                if ($('deliveryNotes').value.trim()) address.notes = $('deliveryNotes').value.trim();
                Object.assign(address,deliveryPoint.read());
                data.deliveryAddress = address;
            }
        }
        return data;
    }
    // Consulta el pedido guardado y comprueba que siga perteneciendo a la cuenta actual.
    async function refreshSummary() {
        const current=flow || previousFlow;
        if(!current?.orderId) return;
        const id=current.orderId,owner=current.userId;
        const session=await api.session();
        if(session.user?.id!==owner) {if(flow===current) {flow=null;save();}hideTracking();throw new Error('Inicia sesión con la cuenta de este pedido.');}
        const summary=await api.orderSummary(id),order=summary.data;
        if(current!==(flow || previousFlow)) throw new Error('El pedido cambió durante la consulta.');
        if(flow===current && !flow.cartSignature) {
            const orderLines=order.items.map(line=>({productId:line.productId,quantity:line.quantity}));
            const cartLines=items.map(({productId,name,quantity,unitsPerItem})=>({productId,name,quantity,unitsPerItem}));
            if(window.SandwichCart.signature(orderLines)!==window.SandwichCart.signature(cartLines) || items.some(item=>item.promotionId)) separatePrevious();
            else {flow.cartSignature=cartSignature;save();}
        }
        renderTracking(order,summary.warnings,flow!==current);
        if(flow===current) renderOfficial({...order.totals,items:order.items,delivery:order.delivery});return order;
    }
    $('checkoutSummaryRefresh')?.addEventListener('click',async()=>{const button=$('checkoutSummaryRefresh');button.disabled=true;try{await refreshSummary();}catch(error){announce(error.message);}finally{button.disabled=false;}});
    const restored=(flow?.orderId || previousFlow?.orderId)?refreshSummary().catch(error=>announce(error.message)):Promise.resolve();
    // Consulta el total antes de confirmar el pedido y preparar el pago.
    async function submit() {
        if (busy) return; busy = true; $('checkoutSubmit').disabled = true;
        try {
            await restored;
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
                flow = { stage: 'creating_order', userId: session.user.id, quoteId: quote.quoteId, orderKey: api.newKey(), paymentKey: api.newKey(),cartSignature,paymentMethod:form.elements.paymentMethod.value }; save();
            }
            // Guarda el pedido con la misma referencia para poder reintentar la solicitud.
            if (!flow.orderId) {
                const response = await api.createOrder(flow.quoteId, flow.orderKey);
                flow.orderId = response.data.order.id; flow.stage = 'payment'; save();
            }
            const activeFlow=flow,order=await refreshSummary();
            if(flow!==activeFlow) throw new Error('El carrito cambió. Consulta nuevamente el total antes de confirmar el pedido.');
            renderOfficial({ ...order.totals, items: order.items, delivery: order.delivery });
            if (order.status === 'payment_confirmed') { flow = null; save(); announce('El servidor confirmó el pago de este pedido.'); $('checkoutSubmit').hidden = true; return; }
            if (order.status === 'cancelled') { flow = null; quote = null; save(); $('checkoutSubmit').textContent = 'Consultar total'; throw new Error('El pedido fue anulado o venció su plazo. Vuelve a consultar el total para crear otro.'); }
            if(order.payment?.status==='pending_confirmation') {announce('No se pudo comprobar el pago. Actualiza el estado antes de reintentarlo.');return;}
            let response;
            // Conserva el intento de pago y renueva su referencia solo si el anterior ya está cerrado.
            const paymentMethod=flow.paymentMethod || form.elements.paymentMethod.value;
            try {response=await api.startPayment(flow.orderId, paymentMethod, flow.paymentKey);}
            catch(error) {
                if(error.code!=='PAYMENT_ATTEMPT_CLOSED' && !(error.code==='IDEMPOTENCY_CONFLICT' && !flow.paymentMethod)) throw error;
                flow.paymentKey=api.newKey();flow.paymentMethod=paymentMethod;save();
                response=await api.startPayment(flow.orderId, paymentMethod, flow.paymentKey);
            }
            flow.paymentMethod=paymentMethod;save();
            if (response.data.action?.type !== 'redirect' || !response.data.action.url) { announce('El intento de pago sigue pendiente de comprobación. Puedes reintentar con este mismo pedido.'); return; }
            // Comprueba el enlace recibido antes de continuar hacia Webpay.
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
        quote = null;hideTracking();
        try { const session = await api.session(); if (flow && flow.userId !== session.user?.id) { flow = null; save(); } }
        catch { /* La siguiente acción vuelve a comprobar identidad en el servidor. */ }
        $('checkoutSubmit').textContent = flow ? 'Retomar pago del pedido' : 'Consultar total';
    });
    form.addEventListener('input', resetQuote); form.addEventListener('change', resetQuote);
    function paymentView() { $('cardFields').hidden = true; $('cardFields').disabled = true; $('webpayInfo').hidden = false; }
    form.querySelectorAll('[name="paymentMethod"]').forEach(control => control.addEventListener('change', paymentView));
    paymentView(); $('checkoutSubmit').textContent = flow ? 'Retomar pago del pedido' : 'Consultar total';
    // Carga las sucursales disponibles para retiro y delivery.
    api.catalogContext().then(response => {
        branches = response.data.branches;
        const branchLabel=branch=>[branch.name,[branch.address?.street,branch.address?.commune].filter(Boolean).join(', ')].filter(Boolean).join(' — ');
        const selected = $('pickupBranch').value; $('pickupBranch').replaceChildren(new Option('Selecciona una sucursal', ''));
        for (const branch of branches.filter(branch=>branch.pickupEnabled)) $('pickupBranch').append(new Option(branchLabel(branch), branch.slug || branch.id));
        $('pickupBranch').value = selected;
        const deliverySelected=$('deliveryBranch').value;$('deliveryBranch').replaceChildren(new Option('Selecciona una sucursal',''));
        for(const branch of branches.filter(branch=>branch.deliveryEnabled)) $('deliveryBranch').append(new Option(branchLabel(branch),branch.id));
        $('deliveryBranch').value=deliverySelected;
        let catalogBranchId='';try {catalogBranchId=localStorage.getItem('sandwichdv:catalog-branch') || '';} catch {}
        const preferred=branches.find(branch=>branch.id===catalogBranchId);
        if(preferred?.pickupEnabled) {$('pickupBranch').value=preferred.slug || preferred.id;$('pickupBranchInfo').textContent=`${preferred.address.street}, ${preferred.address.commune}.`;}
        if(preferred?.deliveryEnabled) $('deliveryBranch').value=preferred.id;
    }).catch(() => announce('No se pudieron consultar las sucursales. Vuelve a cargar la página.'));
    $('pickupBranch').addEventListener('change', () => {
        const branch = branches.find(branch => (branch.slug || branch.id) === $('pickupBranch').value);
        if (branch) $('pickupBranchInfo').textContent = `${branch.address.street}, ${branch.address.commune}.`;
    });
})();
