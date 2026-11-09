// Perfil propio: datos de la sesión real y tarjetas inscritas en el proveedor.
(() => {
    'use strict';
    const modal = document.getElementById('perfilModal');
    if (!modal) return;
    const authCard = document.getElementById('authCard');
    const status = document.getElementById('authStatus');
    const panel = document.createElement('section');
    panel.className = 'account-panel'; panel.id = 'accountPanel'; panel.hidden = true;
    panel.setAttribute('aria-labelledby', 'accountGreeting');
    panel.innerHTML = `
        <div class="account-loading" id="accountLoading" role="status">Consultando tu cuenta…</div>
        <button type="button" class="auth-ghost account-retry" id="accountRetry" hidden>Volver a intentar</button>
        <div class="account-layout" id="accountContent" hidden>
            <div class="account-details">
                <div class="account-heading"><h3><span id="accountGreeting"></span></h3><span class="account-role" id="accountRole" hidden></span><p class="auth-intro" id="accountIntro">Mantén tus datos al día para tu próximo pedido.</p></div>
                <p class="account-email" id="accountEmail"></p>
                <form id="accountProfileForm">
                    <div class="auth-field"><label for="accountName">Nombre completo</label><input id="accountName" name="name" autocomplete="name" minlength="3" maxlength="100" required></div>
                    <fieldset class="account-address" id="accountAddressFields"><legend>Dirección de entrega</legend><div class="auth-register-grid">
                        <div class="auth-field auth-field-wide"><label for="accountStreet">Calle y número</label><input id="accountStreet" name="street" autocomplete="address-line1" minlength="5" maxlength="160" required></div>
                        <div class="auth-field"><label for="accountApartment">Depto. / casa <span>(opcional)</span></label><input id="accountApartment" name="apartment" autocomplete="address-line2" maxlength="60"></div>
                        <div class="auth-field"><label for="accountCommune">Comuna</label><input id="accountCommune" name="commune" autocomplete="address-level3" minlength="2" maxlength="80" required></div>
                        <div class="auth-field"><label for="accountProvince">Provincia</label><input id="accountProvince" name="province" autocomplete="address-level2" minlength="2" maxlength="80" required></div>
                        <div class="auth-field"><label for="accountRegion">Región</label><input id="accountRegion" name="region" autocomplete="address-level1" minlength="2" maxlength="80" required></div>
                        <div class="auth-field auth-field-wide"><label for="accountNotes">Indicaciones <span>(opcional)</span></label><input id="accountNotes" name="notes" maxlength="200" placeholder="Ej. timbre o referencia para la entrega"></div>
                    </div><section id="accountLocation" aria-label="Validación de la dirección guardada"></section></fieldset>
                    <button type="submit" class="auth-submit" id="accountSave">Guardar cambios</button>
                </form>
            </div>
            <aside class="account-sidebar"><h3 id="accountSideTitle">Tu cuenta,<br>a tu manera.</h3><p id="accountSideDescription">Tu nombre, tu dirección y tus medios de pago en un mismo lugar.</p>
                <section class="account-cards" id="accountCardsSection" aria-labelledby="accountCardsTitle"><div class="account-cards-heading"><h4 id="accountCardsTitle">Mis tarjetas</h4><span class="account-test-badge">Pruebas</span></div>
                    <p class="account-cards-note">Crédito o débito. La inscripción se realiza en Transbank de pruebas.</p>
                    <div id="accountCardsList" aria-live="polite"></div>
                    <div id="accountAddFields"><label class="account-consent"><input type="checkbox" id="accountCardConsent"> Quiero guardar una tarjeta en mi cuenta.</label><button type="button" class="auth-ghost" id="accountAddCard" disabled>Añadir tarjeta</button><small>Usa únicamente una tarjeta de prueba.</small></div>
                    <p id="accountCardStatus" class="account-card-status" role="status" hidden></p>
                </section>
                <div class="account-actions">
                    <a href="admin.html" class="auth-link account-admin" id="accountAdmin" hidden><span id="accountAdminLabel">Abrir administración</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></a>
                    <button type="button" class="auth-link account-logout" id="accountLogout">Cerrar sesión</button>
                </div>
            </aside>
        </div>`;
    authCard.after(panel);
    const $ = id => document.getElementById(id);
    const teamProfiles = {
        administrator: { label: 'Administrador', description: 'Gestiona el catálogo, las cuentas del equipo y la operación de la tienda.', action: 'Abrir administración', href: 'admin.html' },
        owner: { label: 'Dueño', description: 'Consulta los resultados de la tienda y revisa tu catálogo desde un mismo lugar.', action: 'Ver resumen de tienda', href: 'admin.html#resumen' },
        dispatch: { label: 'Despacho y cocina', description: 'Revisa los pedidos pagados y las órdenes de preparación y entrega.', action: 'Abrir despacho', href: 'admin.html#despacho' },
        cashier: { label: 'Cajero virtual', description: 'Consulta las ventas de tu caja, revisa sus pagos y gestiona las boletas.', action: 'Abrir mi caja', href: 'caja.html' }
    };
    const form = $('accountProfileForm');
    const accountLocation=window.SandwichLocation.mount($('accountLocation'),{prefix:'account-point',getAddress:()=>({street:$('accountStreet').value.trim(),commune:$('accountCommune').value.trim(),province:$('accountProvince').value.trim(),region:$('accountRegion').value.trim()})});
    for(const id of ['accountStreet','accountCommune','accountProvince','accountRegion']) $(id).addEventListener('input',()=>accountLocation.invalidate());
    let user = null, version = 0, available = false, cards = [], busy = false, profileDirty = false, returnMessage = '';
    function announce(message) { status.textContent = message; status.hidden = false; }
    function cardStatus(message) { $('accountCardStatus').textContent = message; $('accountCardStatus').hidden = !message; }
    // Muestra el acceso al espacio de trabajo que corresponde al rol de la cuenta.
    function navigation() {
        document.querySelectorAll('.navbar [data-bs-target="#perfilModal"]').forEach(button => {
            button.setAttribute('aria-label', user ? 'Mi cuenta' : 'Perfil de usuario');
            button.dataset.authenticated = String(Boolean(user));
            button.title = user ? `Mi cuenta: ${user.name}` : 'Iniciar sesión o crear cuenta';
        });
    }
    function showGuest(view = 'login') {
        user = null; navigation(); panel.hidden = true; panel.inert = true;
        authCard.hidden = false; authCard.inert = false;
        window.SandwichAuth?.setView(view, modal.classList.contains('show'));
    }
    // Completa el perfil y separa los campos del cliente de los datos del equipo.
    function renderProfile(nextUser, fill = true) {
        user = nextUser; navigation();
        authCard.hidden = true; authCard.inert = true; panel.hidden = false; panel.inert = false;
        $('accountLoading').hidden = true; $('accountRetry').hidden = true; $('accountContent').hidden = false;
        $('accountGreeting').textContent = user.name; $('accountEmail').textContent = user.email;
        const client = user.role === 'client';
        const team = teamProfiles[user.role];
        panel.dataset.accountKind = client ? 'client' : 'team';
        $('accountRole').hidden = !team;
        $('accountRole').textContent = team?.label || '';
        $('accountIntro').textContent = client ? 'Mantén tus datos al día para tu próximo pedido.' : 'Actualiza el nombre que usas en el equipo.';
        if (client) $('accountSideTitle').innerHTML = 'Tu cuenta,<br>a tu manera.';
        else $('accountSideTitle').textContent = 'Tu espacio de trabajo.';
        $('accountSideDescription').textContent = team?.description || 'Tu nombre, tu dirección y tus medios de pago en un mismo lugar.';
        $('accountAdmin').hidden = !['administrator', 'owner', 'dispatch', 'cashier'].includes(user.role);
        $('accountAdminLabel').textContent = team?.action || 'Abrir administración';
        $('accountAdmin').setAttribute('href', team?.href || 'admin.html');
        $('accountAddressFields').hidden = !client; $('accountAddressFields').disabled = !client;
        $('accountCardsSection').hidden = !client;
        if (fill) {
            $('accountName').value = user.name;
            for (const [key, id] of Object.entries({ street: 'accountStreet', apartment: 'accountApartment', commune: 'accountCommune', province: 'accountProvince', region: 'accountRegion', notes: 'accountNotes' })) $(id).value = user.address?.[key] || '';
            accountLocation.set(user.address);
            profileDirty = false;
        }
        window.bootstrap?.Modal.getInstance(modal)?.handleUpdate();
    }
    // Muestra las tarjetas inscritas y la opción para quitarlas de la cuenta.
    function renderCards() {
        const list = $('accountCardsList'); list.replaceChildren();
        for (const card of cards) {
            const tile = document.createElement('div'); tile.className = 'account-bank-card';
            const brand = document.createElement('strong'); brand.textContent = card.brand;
            const masked = document.createElement('p'); masked.className = 'account-card-number'; masked.textContent = `••••  ••••  ••••  ${card.last4}`;
            const caption = document.createElement('small'); caption.textContent = 'Tarjeta de prueba guardada';
            const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'account-remove-card'; remove.textContent = card.removalPending ? 'Reintentar eliminación' : 'Eliminar tarjeta';
            const confirmation = document.createElement('div'); confirmation.className = 'account-card-confirmation'; confirmation.hidden = true;
            const question = document.createElement('p'); question.textContent = '¿Eliminar esta tarjeta de tu cuenta?';
            const yes = document.createElement('button'); yes.type = 'button'; yes.className = 'auth-ghost'; yes.textContent = 'Sí, eliminar';
            const no = document.createElement('button'); no.type = 'button'; no.className = 'auth-link'; no.textContent = 'Cancelar';
            remove.addEventListener('click', () => { confirmation.hidden = false; remove.hidden = true; yes.focus(); });
            no.addEventListener('click', () => { confirmation.hidden = true; remove.hidden = false; remove.focus(); });
            yes.addEventListener('click', async () => {
                yes.disabled = true; no.disabled = true; cardStatus('Eliminando tarjeta…');
                try { await window.SandwichApi.removePaymentMethod(card.id); await loadCards(); cardStatus('Tarjeta eliminada de tu cuenta.'); }
                catch (error) { cardStatus(error.message); yes.disabled = false; no.disabled = false; }
            });
            confirmation.append(question, yes, no); tile.append(brand, masked, caption, remove, confirmation); list.append(tile);
        }
        if (!cards.length) { const empty = document.createElement('p'); empty.className = 'account-card-empty'; empty.textContent = 'Todavía no tienes una tarjeta guardada.'; list.append(empty); }
        $('accountAddFields').hidden = cards.length > 0;
        $('accountAddCard').disabled = !available || !$('accountCardConsent').checked || busy;
    }
    async function loadCards() {
        const ownId = user?.id;
        const response = await window.SandwichApi.paymentMethods();
        if (user?.id !== ownId) return;
        cards = response.data.cards; available = response.data.enrollmentAvailable; renderCards();
        if (!available) cardStatus('La inscripción de tarjetas no está disponible por el momento.');
    }
    // Consulta la sesión al abrir Mi cuenta para mostrar el formulario o el perfil.
    async function open(view = 'login') {
        const current = ++version;
        cards = []; available = false; renderCards();
        status.hidden = true; authCard.hidden = true; authCard.inert = true; panel.hidden = false; panel.inert = false;
        $('accountContent').hidden = true; $('accountLoading').hidden = false; $('accountLoading').textContent = 'Consultando tu cuenta…'; $('accountRetry').hidden = true;
        try {
            const session = await window.SandwichApi.session();
            if (current !== version) return;
            if (!session.authenticated || !session.user) { showGuest(view); return; }
            renderProfile(session.user); cardStatus(returnMessage); returnMessage = ''; $('accountCardConsent').checked = false;
            if (user.role === 'client') {
                try { await loadCards(); } catch (error) { cardStatus(error.message); }
            }
        } catch (error) {
            if (current !== version) return;
            $('accountLoading').textContent = 'No pudimos comprobar tu cuenta. Vuelve a intentarlo.'; $('accountRetry').hidden = false;
        }
    }
    form.addEventListener('input', () => { profileDirty = true; status.hidden = true; });
    form.addEventListener('submit', async event => {
        event.preventDefault(); if (!user || !form.reportValidity() || busy) return;
        busy = true; $('accountSave').disabled = true; announce('Guardando tus datos…');
        try {
            const payload = { name: $('accountName').value.trim() };
            if (user.role === 'client') {
                payload.address = { street: $('accountStreet').value.trim(), commune: $('accountCommune').value.trim(), province: $('accountProvince').value.trim(), region: $('accountRegion').value.trim() };
                for (const [key, id] of [['apartment', 'accountApartment'], ['notes', 'accountNotes']]) if ($(id).value.trim()) payload.address[key] = $(id).value.trim();
                const validation=accountLocation.read();if(validation) Object.assign(payload.address,validation);
            }
            const response = await window.SandwichApi.updateProfile(payload);
            renderProfile(response.data.user); announce('Tus datos se guardaron correctamente.');
            document.dispatchEvent(new Event('auth:session-changed'));
        } catch (error) { announce(error.message); }
        finally { busy = false; $('accountSave').disabled = false; }
    });
    $('accountCardConsent').addEventListener('change', renderCards);
    $('accountAddCard').addEventListener('click', async () => {
        if (busy || !$('accountCardConsent').checked) return;
        if (profileDirty) { cardStatus('Guarda primero los cambios de tu perfil para continuar.'); return; }
        busy = true; renderCards(); cardStatus('Preparando la inscripción…');
        try {
            const response = await window.SandwichApi.addPaymentMethod();
            if (!response.data.action) { cardStatus('La inscripción se está preparando. Vuelve a intentarlo en un momento.'); return; }
            const url = new URL(response.data.action.url, location.origin);
            if (url.origin !== location.origin) throw new Error('No se pudo abrir la inscripción.');
            location.assign(url.href);
        } catch (error) { cardStatus(error.message); }
        finally { busy = false; renderCards(); }
    });
    $('accountLogout').addEventListener('click', async () => {
        if (busy) return;
        busy = true; $('accountLogout').disabled = true;
        try { await window.SandwichApi.logout(); accountLocation.clear(false);form.reset(); cards = []; showGuest(); document.dispatchEvent(new Event('auth:session-changed')); }
        catch (error) { announce(error.message); }
        finally { busy = false; $('accountLogout').disabled = false; }
    });
    $('accountRetry').addEventListener('click', () => open());
    modal.addEventListener('show.bs.modal', event => open(event.relatedTarget?.dataset.authOpenView === 'register' ? 'register' : 'login'));
    modal.addEventListener('hidden.bs.modal', () => { version++; accountLocation.cancel();status.hidden = true; });
    document.addEventListener('auth:session-changed', async () => {
        try { const session = await window.SandwichApi.session(); user = session.user; navigation(); if (user && modal.classList.contains('show') && !panel.hidden) renderProfile(user, !profileDirty); }
        catch { /* Una comprobación fallida no presenta una sesión nueva como válida. */ }
    });
    window.SandwichAccount = Object.freeze({ get authenticated() { return Boolean(user); }, open });
    document.addEventListener('DOMContentLoaded', async () => {
        try { const session = await window.SandwichApi.session(); user = session.user; navigation(); } catch { /* Se muestra el error al abrir el perfil. */ }
        const query = new URLSearchParams(location.search);
        if (['cards', 'login'].includes(query.get('account'))) {
            const state = query.get('account') === 'cards' ? query.get('card') : null;
            if (state) {
                returnMessage = state === 'added' ? 'La inscripción terminó. Revisa tus tarjetas guardadas.' : state === 'declined' ? 'La tarjeta no pudo inscribirse. Puedes volver a intentarlo.' : 'La inscripción sigue pendiente de comprobación.';
                // El mensaje solo describe el retorno; la lista se obtiene siempre del servidor.
            }
            window.bootstrap?.Modal.getOrCreateInstance(modal)?.show();
            history.replaceState(null, '', location.pathname + location.hash);
        }
    });
})();
