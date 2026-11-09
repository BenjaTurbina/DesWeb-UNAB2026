// Conecta el botón de impresión del comprobante con la impresión del navegador.
(() => {
    'use strict';
    document.getElementById('receiptPrint')?.addEventListener('click',()=>window.print());
})();
