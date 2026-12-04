// Solo conserva el resumen del carrito durante esta pestaña.
// El servidor calcula los precios y descuentos al preparar el pedido.
(() => {
    'use strict';
    const key = 'sandwichdv.checkoutCart';

    function validItem(item) {
        return item && typeof item.name === 'string' && item.name.trim().length > 0 &&
            item.name.length <= 160 && Number.isSafeInteger(item.price) && item.price >= 0 &&
            Number.isSafeInteger(item.quantity) && item.quantity > 0 &&
            Number.isSafeInteger(item.price * item.quantity);
    }

    // Conserva los datos necesarios del producto y revisa la ruta de su imagen.
    function clean(item) {
        const image = typeof item.image === 'string' &&
            (item.image.startsWith('imagenes/') || item.image.startsWith('/imagenes/') || /^\/media\/[a-f\d]{24}$/i.test(item.image)) &&
            !item.image.split('/').includes('..') ? item.image : '';
        const productId = /^[a-f\d]{24}$/i.test(item.productId || '') ? item.productId : undefined;
        const promotionId = /^[a-f\d]{24}$/i.test(item.promotionId || '') ? item.promotionId : undefined;
        const unitsPerItem = Number.isSafeInteger(item.unitsPerItem) && item.unitsPerItem >= 1 && item.unitsPerItem <= 99 ? item.unitsPerItem : 1;
        const chargedUnits = Number.isSafeInteger(item.chargedUnits) && item.chargedUnits >= 1 && item.chargedUnits <= unitsPerItem ? item.chargedUnits : 1;
        return { name: item.name.trim(), price: item.price, quantity: item.quantity, image, productId, promotionId, unitsPerItem, chargedUnits };
    }

    // Recupera el carrito de esta pestaña y descarta las filas que no sean válidas.
    function read() {
        try {
            const data = JSON.parse(sessionStorage.getItem(key));
            if (data?.version !== 1 || !Array.isArray(data.items) || data.items.length > 100) return [];
            return data.items.filter(validItem).map(clean);
        } catch (_) {
            return [];
        }
    }

    function save(items) {
        if (!Array.isArray(items) || items.length > 100 || !items.every(validItem)) return false;
        try {
            sessionStorage.setItem(key, JSON.stringify({ version: 1, items: items.map(clean) }));
            return true;
        } catch (_) {
            return false;
        }
    }

    // Resume productos y cantidades para detectar si cambió el carrito.
    function signature(items=read()) {
        const lines=new Map();
        for(const item of items) {
            const id=JSON.stringify([item.productId || item.name,item.promotionId || '']);
            lines.set(id,(lines.get(id) || 0)+item.quantity*(item.unitsPerItem || 1));
        }
        return JSON.stringify([...lines].sort(([a],[b])=>a.localeCompare(b)));
    }
    window.SandwichCart = Object.freeze({ read, save, signature });
})();
