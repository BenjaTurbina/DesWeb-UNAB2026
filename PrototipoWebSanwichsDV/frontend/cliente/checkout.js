// Organiza el resumen del carrito, la sesión y las opciones de entrega y pago.
(() => {
    'use strict';
    const form = document.getElementById('checkoutForm');
    if (!form) return;
    const $ = id => document.getElementById(id);
    const money = value => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(value);
    const items = window.SandwichCart?.read() || [];
    const cartSignature = window.SandwichCart.signature(items);
    let sessionConfirmed = false;
    let sessionRequest = 0;
    let sessionUser = null;
    const branches = {
        recoleta: 'Av. Recoleta 450, Santiago. Lunes a sábado: 11:30–22:00 · Domingo: 12:00–20:00.',
        providencia: 'Av. Providencia 1240, Providencia. Lunes a domingo: 12:00–23:00.',
        centro: 'Paseo Huérfanos 890, Santiago. Lunes a viernes: 10:30–20:30.'
    };

    let subtotal = 0;
    let quantity = 0;
    for (const item of items) {
        subtotal += item.price * item.quantity;
        quantity += item.quantity;
        const row = document.createElement('li');
        row.className = 'checkout-item';
        if (item.image) {
            const image = document.createElement('img');
            image.className = 'checkout-item-image';
            image.src = item.image;
            image.alt = item.name;
            image.addEventListener('error', () => {
                const fallback = document.createElement('span');
                fallback.className = 'checkout-item-image checkout-item-fallback';
                fallback.textContent = '×' + item.quantity;
                fallback.setAttribute('aria-hidden', 'true');
                image.replaceWith(fallback);
            }, { once: true });
            row.append(image);
        } else {
            const fallback = document.createElement('span');
            fallback.className = 'checkout-item-image checkout-item-fallback';
            fallback.textContent = '×' + item.quantity;
            fallback.setAttribute('aria-hidden', 'true');
            row.append(fallback);
        }
        const details = document.createElement('div');
        const title = document.createElement('h3');
        title.textContent = item.name;
        const line = document.createElement('div');
        line.className = 'checkout-item-detail';
        const count = document.createElement('span');
        count.textContent = `${item.quantity} × ${money(item.price)}`;
        const total = document.createElement('strong');
        total.textContent = money(item.price * item.quantity);
        line.append(count, total);
        details.append(title, line);
        row.append(details);
        $('checkoutItems').append(row);
    }
    $('checkoutItemCount').textContent = `${quantity} ${quantity === 1 ? 'producto' : 'productos'}`;
    $('checkoutSubtotal').textContent = money(subtotal);
    $('checkoutTotal').textContent = money(subtotal);
    $('checkoutEmpty').hidden = items.length > 0;
    $('checkoutTotals').hidden = items.length === 0;
    $('checkoutShippingNote').hidden = items.length === 0;
    $('checkoutSubmit').disabled = items.length === 0;
    $('checkoutSubmit').hidden = items.length === 0;
    $('checkoutEdit').textContent = items.length ? 'Editar mi carrito' : 'Volver a la carta';

    function resetStatus() { $('checkoutStatus').hidden = true; }

    // Completa los datos de la cuenta y habilita la compra solo para clientes.
    function renderSession(user) {
        const accountChanged = sessionUser?.id !== user?.id;
        sessionUser = user;
        sessionConfirmed = Boolean(user && user.role === 'client');
        document.querySelector('.checkout-account').classList.toggle('session-confirmed', sessionConfirmed);
        for (const id of ['checkoutDeliverySection', 'checkoutPaymentSection']) {
            const section = $(id);
            section.disabled = !sessionConfirmed;
            section.classList.toggle('checkout-locked', !sessionConfirmed);
            section.setAttribute('aria-disabled', String(!sessionConfirmed));
        }
        $('checkoutSummary').classList.toggle('checkout-locked', !sessionConfirmed);
        $('checkoutSubmit').disabled = !sessionConfirmed || items.length === 0;
        $('checkoutLoginNotice').hidden = sessionConfirmed || items.length === 0;
        $('checkoutAccountActions').hidden = sessionConfirmed;
        $('checkoutAccountStatus').textContent = user ? `Sesión iniciada: ${user.name}` : 'Identificación requerida';
        $('checkoutIdentityRequirement').textContent = user
            ? 'Usaremos el nombre, correo y teléfono de tu cuenta. Solo elige cómo recibir tu pedido y el método de pago.'
            : 'Para comprar necesitas una cuenta e iniciar sesión. Así podemos identificar tu pedido.';
        if (accountChanged) {
            window.SandwichDeliveryPoint?.clear();
            $('newDeliveryAddressFields').querySelectorAll('input, textarea').forEach(input => {
                input.value = '';
                input.setCustomValidity('');
            });
            $('accountAddressOption').checked = true;
        }
        const savedAddress = hasAccountAddress();
        $('accountAddressOption').disabled = !savedAddress;
        $('accountAddressStreet').textContent = savedAddress
            ? user.address.trim()
            : user ? 'Tu cuenta todavía no tiene una dirección de entrega completa.' : 'Inicia sesión para ver tu dirección guardada.';
        $('accountAddressLocation').textContent = savedAddress
            ? [user.commune, user.province, user.region].map(value => value.trim()).join(', ')
            : user ? 'Selecciona otra dirección para recibir este pedido.' : '';
        if (user && !savedAddress) form.elements.deliveryAddressMode.value = 'custom';
        $('accountAddressCoordinates').textContent=savedAddress?(user.validationId?'Dirección validada. La cobertura se comprobará al cotizar.':'Valida la dirección en Mi cuenta, o indica otra dirección y pulsa Validar dirección.') : '';
        updateAddress();
    }

    function hasAccountAddress() {
        return ['address', 'commune', 'province', 'region'].every(key =>
            typeof sessionUser?.[key] === 'string' && sessionUser[key].trim().length >= (key === 'address' ? 5 : 2));
    }

    function updateAddress() {
        const custom = form.elements.deliveryAddressMode.value === 'custom';
        $('newDeliveryAddressFields').hidden = !custom;
        $('newDeliveryAddressFields').disabled = !custom || !sessionConfirmed || form.elements.deliveryMethod.value !== 'delivery';
        resetStatus();
    }

    async function verifySession() {
        const request = ++sessionRequest;
        let user = null;
        try {
            // Consulta la sesión en el servidor antes de completar los datos de la cuenta.
            // La dirección alternativa se usa solo en este pedido.
            {
                const data = await window.SandwichApi.session();
                if (!data) throw new Error('Respuesta de sesión inválida.');
                const validId = typeof data.user?.id === 'string' ? data.user.id.trim().length > 0 : Number.isSafeInteger(data.user?.id) && data.user.id > 0;
                if (data.authenticated === true && validId && typeof data.user.name === 'string' && data.user.name.trim()) {
                    const address = data.user.address;
                    user = { ...data.user, address: address?.street || '', commune: address?.commune || '', province: address?.province || '', region: address?.region || '',validationId:address?.validationId || null };
                }
            }
        } catch (_) {
            // Sin sesión válida o sin backend disponible, el checkout sigue bloqueado.
        }
        if (request !== sessionRequest) return false;
        renderSession(user);
        return sessionConfirmed;
    }

    // Muestra los campos que corresponden a delivery o retiro.
    function updateDelivery() {
        const pickup = form.elements.deliveryMethod.value === 'pickup';
        $('pickupFields').hidden = !pickup;
        $('pickupFields').disabled = !pickup;
        $('deliveryFields').hidden = pickup;
        $('deliveryFields').disabled = pickup;
        updateAddress();
        $('checkoutShipping').textContent = pickup ? 'Sin costo' : 'Por confirmar';
        $('checkoutTotalLabel').textContent = pickup ? 'Total' : 'Total por confirmar';
        $('checkoutTotal').textContent = pickup ? money(subtotal) : '—';
        $('checkoutShippingNote').textContent = pickup
            ? 'Revisa tus productos y elige la sucursal donde quieres retirar.'
            : 'El costo del delivery se confirmará antes del pago. El subtotal corresponde solo a los productos.';
        resetStatus();
    }

    // Actualiza el aviso según el medio de pago seleccionado.
    function updatePayment() {
        const card = form.elements.paymentMethod.value === 'card';
        $('cardFields').hidden = !card;
        $('webpayInfo').hidden = card;
        resetStatus();
    }

    form.querySelectorAll('[name="deliveryMethod"]').forEach(input => input.addEventListener('change', updateDelivery));
    form.querySelectorAll('[name="deliveryAddressMode"]').forEach(input => input.addEventListener('change', updateAddress));
    form.querySelectorAll('[name="paymentMethod"]').forEach(input => input.addEventListener('change', updatePayment));
    $('pickupBranch').addEventListener('change', () => {
        $('pickupBranchInfo').textContent = branches[$('pickupBranch').value] || 'Selecciona una sucursal para ver su dirección y horario.';
    });
    form.addEventListener('input', resetStatus);
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (!items.length) return;
        if (!sessionConfirmed || !await verifySession()) {
            $('checkoutLogin').focus();
            return;
        }
        if (!window.SandwichCheckout?.submit) {
            $('checkoutStatus').textContent='No se pudo preparar el pago. Recarga la página y vuelve a intentarlo.';
            $('checkoutStatus').hidden=false;return;
        }
        if (window.SandwichCheckout?.pending) { await window.SandwichCheckout.submit(); return; }
        const delivery = form.elements.deliveryMethod.value === 'delivery';
        const customAddress = delivery && form.elements.deliveryAddressMode.value === 'custom';
        if (delivery && !customAddress && !hasAccountAddress()) return;
        for (const [id, minLength, message] of [
            ['deliveryAddress', 5, 'Escribe la calle y el número de tu dirección.'],
            ['deliveryCommune', 2, 'Escribe la comuna de entrega.'],
            ['deliveryProvince', 2, 'Escribe la provincia de entrega.'],
            ['deliveryRegion', 2, 'Escribe la región de entrega.']
        ]) {
            const input = $(id);
            input.setCustomValidity(customAddress && input.value.trim().length < minLength ? message : '');
        }
        if (!form.reportValidity()) return;
        await window.SandwichCheckout.submit();
    });
    form.querySelectorAll('input, textarea').forEach(input => input.addEventListener('input', () => input.setCustomValidity('')));
    window.addEventListener('pageshow', event => {
        if (window.SandwichCart.signature() !== cartSignature) { window.location.reload(); return; }
        // Actualiza la sesión al volver a la página sin guardar los datos del formulario de acceso.
        $('checkoutStatus').hidden = true;
        if (event.persisted) {
            renderSession(null);
            verifySession();
        }
    });
    // Cuando cambia el acceso, consulta otra vez la sesión en el servidor.
    document.addEventListener('auth:session-changed', verifySession);
    document.getElementById('perfilModal').addEventListener('hidden.bs.modal', verifySession);
    window.addEventListener('focus', () => { if (sessionConfirmed) verifySession(); });
    updateDelivery();
    updatePayment();
    renderSession(null);
    verifySession();
})();
