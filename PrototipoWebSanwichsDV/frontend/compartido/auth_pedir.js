// Controla los formularios de acceso, registro y verificación de correo.
(() => {
    'use strict';
    const modal = document.getElementById('perfilModal');
    if (!modal) return;
    const card = modal.querySelector('#authCard');
    const verificationPanel=document.createElement('section');
    verificationPanel.className='auth-verify';verificationPanel.hidden=true;verificationPanel.setAttribute('aria-labelledby','auth-verify-title');
    verificationPanel.innerHTML=`<form id="authVerifyForm"><h3 id="auth-verify-title">Verifica tu correo</h3><p id="authVerificationMessage" class="auth-intro" role="status">Preparando tu solicitud…</p><div class="auth-field"><label for="auth-verify-code">Código de seis dígitos</label><input id="auth-verify-code" name="auth-verify-code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required></div><button type="submit" class="auth-submit" id="authVerifySubmit">Verificar correo</button><button type="button" class="auth-link" id="authVerificationResend">Enviar otro código</button><button type="button" class="auth-link" id="authVerificationRefresh">Consultar estado del envío</button><button type="button" class="auth-link" data-auth-view="login">Volver a iniciar sesión</button></form>`;
    card.append(verificationPanel);
    const status = modal.querySelector('#authStatus');
    const strength = modal.querySelector('.auth-strength');
    const password = modal.querySelector('#auth-register-password');
    const loginEmail = modal.querySelector('#auth-login-email');
    const remember = modal.querySelector('#authRemember');
    const registerForm = modal.querySelector('#authRegisterForm');
    const runInput = modal.querySelector('#auth-register-run');
    const birthdate = modal.querySelector('#auth-register-birthdate');
    const phoneInput = modal.querySelector('#auth-register-phone');
    const nationalPhone = value => {
        let digits = value.replace(/\D/g, '');
        if (digits.length > 9 && digits.startsWith('56')) digits = digits.slice(2);
        return digits.slice(0, 9);
    };
    phoneInput.addEventListener('input', () => { phoneInput.value = nationalPhone(phoneInput.value); });
    phoneInput.addEventListener('paste', event => {
        const pasted = event.clipboardData?.getData('text');
        if (!pasted) return;
        event.preventDefault();
        phoneInput.value = nationalPhone(pasted);
        phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    birthdate.max = today;
    const panels = {
        login: modal.querySelector('.auth-login'),
        register: modal.querySelector('.auth-register'),
        reset: modal.querySelector('.auth-reset'),
        verify:verificationPanel
    };
    function setView(view, focus = true) {
        if (!panels[view]) return;
        card.dataset.authView = view;
        Object.entries(panels).forEach(([key, panel]) => {
            panel.inert = key !== view;
            panel.setAttribute('aria-hidden', String(key !== view));
        });
        panels.reset.hidden = view !== 'reset';
        panels.verify.hidden = view !== 'verify';
        ['left', 'right'].forEach(side => {
            const panel = modal.querySelector('.auth-overlay-' + side);
            const active = side === 'left' ? view === 'register' : view === 'login';
            panel.inert = !active;
            panel.setAttribute('aria-hidden', String(!active));
        });
        status.hidden = true;
        if (focus) panels[view].querySelector('input').focus({ preventScroll: true });
        // Recalcula la posición si cambia la altura del modal.
        window.bootstrap?.Modal.getInstance(modal)?.handleUpdate();
        document.dispatchEvent(new CustomEvent('auth:view-changed',{detail:{view}}));
    }
    function fieldError(input, message = '') {
        input.setCustomValidity(message);
        if (message) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
        const errorId = input.id + '-error';
        let hint = document.getElementById(errorId);
        if (!hint && message) {
            hint = document.createElement('small');
            hint.id = errorId; hint.className = 'auth-field-error';
            input.closest('.auth-field').append(hint);
        }
        if (hint) { hint.textContent = message; hint.hidden = !message; }
        const describedBy = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== errorId);
        if (message) describedBy.push(errorId);
        if (describedBy.length) input.setAttribute('aria-describedby', describedBy.join(' '));
        else input.removeAttribute('aria-describedby');
    }
    function showErrors(form, fields = []) {
        const registerFields = { run: 'run', name: 'name', birthDate: 'birthdate', sex: 'sex', email: 'email', password: 'password', phone: 'phone', 'address.street': 'address', 'address.commune': 'commune', 'address.province': 'province', 'address.region': 'region' };
        const prefix = form === registerForm ? 'auth-register-' : form.id === 'authLoginForm' ? 'auth-login-' : form.id==='authVerifyForm'?'auth-verify-':'auth-reset-';
        const details = [];
        let first;
        for (const issue of fields) {
            const path = issue.field?.replace(/^body\./, '');
            const name = form === registerForm ? registerFields[path] : path;
            const input = name && form.elements.namedItem(prefix + name);
            if (!input || typeof issue.message !== 'string') continue;
            fieldError(input, issue.message);
            first ??= input;
            const label = form.querySelector(`label[for="${input.id}"]`)?.textContent.trim();
            details.push(label ? `${label}: ${issue.message}` : issue.message);
        }
        if (first) { first.focus(); first.scrollIntoView({ block: 'nearest' }); first.reportValidity(); }
        return details;
    }
    window.SandwichAuth = Object.freeze({ setView, showErrors });
    modal.querySelectorAll('button[data-auth-view]').forEach(button => {
        button.addEventListener('click', () => setView(button.dataset.authView));
    });
    modal.querySelectorAll('[data-auth-password]').forEach(button => {
        button.addEventListener('click', () => {
            const input = document.getElementById(button.dataset.authPassword);
            const visible = input.type === 'password';
            input.type = visible ? 'text' : 'password';
            button.textContent = visible ? 'Ocultar' : 'Ver';
            button.setAttribute('aria-label', visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
            button.setAttribute('aria-pressed', String(visible));
        });
    });
    function updateStrength() {
        const value = password.value;
        const score = value ? [value.length > 0, value.length >= 8, /[A-Z]/.test(value), /[0-9]/.test(value), /[^A-Za-z0-9]/.test(value)].filter(Boolean).length : 0;
        strength.style.setProperty('--auth-strength-width', `${score * 20}%`);
        strength.style.setProperty('--auth-strength-color', score <= 2 ? 'red' : score === 3 ? 'var(--color-naranja-2-light)' : score === 4 ? 'var(--color-azul-1-light)' : 'green');
        strength.setAttribute('aria-valuenow', String(score));
        modal.querySelector('#auth-strength-text').textContent = score === 0 ? 'Fortaleza de la contraseña' : score <= 2 ? 'Fortaleza: baja' : score === 3 ? 'Fortaleza: media' : 'Fortaleza: alta';
    }
    password.addEventListener('input', updateStrength);
    modal.querySelectorAll('form input, form select').forEach(input => {
        const clear = () => { fieldError(input); status.hidden = true; };
        input.addEventListener('input', clear);
        input.addEventListener('change', clear);
    });
    function validateRun() {
        const compactRun = runInput.value.replace(/[.\s-]/g, '').toUpperCase();
        runInput.value = compactRun;
        const validRunFormat = /^[0-9]{1,8}[0-9K]$/.test(compactRun);
        let message = 'Escribe el RUN sin puntos ni guion, con su dígito verificador, por ejemplo 123456785.';
        if (validRunFormat) {
            const body = compactRun.slice(0, -1);
            let sum = 0, factor = 2;
            for (const digit of [...body].reverse()) { sum += Number(digit) * factor; factor = factor === 7 ? 2 : factor + 1; }
            const check = 11 - sum % 11;
            const expected = check === 11 ? '0' : check === 10 ? 'K' : String(check);
            message = Number(body) > 0 && compactRun.slice(-1) === expected ? '' : 'El RUN o su dígito verificador no es válido. Revisa el número ingresado.';
        }
        fieldError(runInput, message);
        return !message;
    }
    runInput.addEventListener('blur', () => { if (runInput.value.trim()) validateRun(); });

    function validateRegistration() {
        validateRun();
        ['name', 'address', 'commune', 'province', 'region'].forEach(field => {
            const input = modal.querySelector('#auth-register-' + field);
            input.value = input.value.trim();
            fieldError(input, input.value ? '' : 'Completa este dato.');
        });
        const phone = modal.querySelector('#auth-register-phone');
        const validPhone = /^[2-9]\d{8}$/.test(phone.value);
        fieldError(phone, validPhone ? '' : 'Escribe los 9 dígitos de tu teléfono chileno, sin el prefijo +56.');
        fieldError(birthdate, birthdate.value && birthdate.value <= today ? '' : 'Selecciona una fecha de nacimiento válida.');
        return registerForm.reportValidity();
    }
    try {
        const email = localStorage.getItem('sandwichdv.rememberedEmail');
        if (email) { loginEmail.value = email; remember.checked = true; }
    } catch (_) { /* La interfaz funciona también con almacenamiento bloqueado. */ }
    Object.entries(panels).forEach(([view, panel]) => {
        const form = panel.querySelector('form');
        form.addEventListener('submit', event => {
            event.preventDefault();
            if (view === 'register' && !validateRegistration()) return;
            if (!form.reportValidity()) return;
            const data = Object.fromEntries(new FormData(form));
            const emailKey = `auth-${view === 'register' ? 'register' : view === 'reset' ? 'reset' : 'login'}-email`;
            if(view!=='verify') data[emailKey] = data[emailKey].trim();
            if (view === 'register') {
                data['auth-register-name'] = data['auth-register-name'].trim();
                if (!data['auth-register-name']) {
                    status.textContent = 'Ingresa tu nombre.';
                    status.hidden = false;
                    return;
                }
            }
            if (view === 'login') {
                data.rememberEmail = remember.checked;
                try {
                    if (remember.checked) localStorage.setItem('sandwichdv.rememberedEmail', data[emailKey]);
                    else localStorage.removeItem('sandwichdv.rememberedEmail');
                } catch (_) {}
            }
            // Envía los datos al controlador que realiza la solicitud al servidor.
            // El aviso local se usa si ningún controlador atiende el formulario.
            const request = new CustomEvent('auth:submit', {
                bubbles: true, cancelable: true, detail: { action: view, data, form }
            });
            if (form.dispatchEvent(request)) {
                status.textContent = 'El formulario está listo. Falta conectar el servidor para completar esta solicitud.';
                status.hidden = false;
            }
        });
    });
    modal.addEventListener('shown.bs.modal', event => {
        if (!window.SandwichAccount) setView(event.relatedTarget?.dataset.authOpenView === 'register' ? 'register' : 'login');
    });
    modal.addEventListener('hidden.bs.modal', () => {
        modal.querySelectorAll('input[type="password"], .auth-password input').forEach(input => {
            input.value = '';
            input.type = 'password';
        });
        modal.querySelectorAll('[data-auth-password]').forEach(button => {
            button.textContent = 'Ver';
            button.setAttribute('aria-label', 'Mostrar contraseña');
            button.setAttribute('aria-pressed', 'false');
        });
        updateStrength();
        setView('login', false);
    });
})();
