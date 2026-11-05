/* Cliente de la API propia. Las credenciales internas nunca pertenecen al navegador. */
(() => {
    'use strict';
    let csrfToken = null;
    let sessionRequest = null;
    async function request(path, { method = 'GET', body, key } = {}) {
        if (method !== 'GET' && !csrfToken) await session();
        const headers = { Accept: 'application/json' };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken;
        if (key) headers['Idempotency-Key'] = key;
        const response = await fetch(`/api/v1${path}`, { method, headers, credentials: 'same-origin', cache: 'no-store', ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
        const type = response.headers.get('Content-Type') || '';
        if (!type.includes('application/json')) throw new Error('No se pudo conectar con el servidor de SandwichDV.');
        const payload = await response.json();
        if (!response.ok) {
            const error = new Error(payload.error?.message || 'No se pudo completar la solicitud.');
            Object.assign(error, { status: response.status, code: payload.error?.code, fields: payload.error?.fields, requestId: payload.requestId });
            throw error;
        }
        if (payload.data?.csrfToken) csrfToken = payload.data.csrfToken;
        return payload;
    }
    const session = () => {
        if (!sessionRequest) sessionRequest = request('/session').then(payload => payload.data).finally(() => { sessionRequest = null; });
        return sessionRequest;
    };
    const query = values => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(values || {})) {
            if (value === undefined) continue;
            for (const item of Array.isArray(value) ? value : [value]) params.append(key, String(item));
        }
        return params.size ? `?${params}` : '';
    };
    const mutation = (path, body, key, method = 'POST') => request(path, { method, body, key });
    window.SandwichApi = Object.freeze({
        session,
        login: body => mutation('/session', body),
        register: body => mutation('/clients', body),
        updateProfile: body => mutation('/me/profile', body, null, 'PUT'),
        paymentMethods: () => request('/me/payment-methods'),
        addPaymentMethod: () => mutation('/me/payment-method-enrollments', {}),
        removePaymentMethod: id => mutation(`/me/payment-methods/${encodeURIComponent(id)}`, {}, null, 'DELETE'),
        logout: () => mutation('/session', {}, null, 'DELETE'),
        recoverPassword: email => mutation('/password-recovery-requests', { email }),
        products: filters => request('/products' + query(filters)),
        catalogContext: () => request('/catalog-context'),
        order: id => request(`/me/orders/${encodeURIComponent(id)}`),
        quote: body => mutation('/order-quotes', body),
        createOrder: (quoteId, key) => mutation('/orders', { quoteId }, key),
        startPayment: (orderId, paymentMethod, key) => mutation('/payments', { orderId, paymentMethod }, key),
        salesReport: filters => request('/sales-reports' + query(filters)),
        createProduct: body => mutation('/products', body),
        updateProduct: (id, body) => mutation(`/products/${encodeURIComponent(id)}`, body, null, 'PUT'),
        issueReceipt: (saleId, key) => mutation(`/sales/${encodeURIComponent(saleId)}/receipt`, {}, key),
        users: filters => request('/users' + query(filters)),
        createUser: body => mutation('/users', body),
        updateUser: (id, body) => mutation(`/users/${encodeURIComponent(id)}`, body, null, 'PUT'),
        cancelOrder: (id, reason) => mutation(`/orders/${encodeURIComponent(id)}/cancellation`, { reason }, null, 'PUT'),
        dispatchOrders: filters => request('/dispatch-orders' + query(filters)),
        dispatchNote: id => request(`/orders/${encodeURIComponent(id)}/dispatch-note`),
        newKey: () => crypto.randomUUID()
    });
})();
