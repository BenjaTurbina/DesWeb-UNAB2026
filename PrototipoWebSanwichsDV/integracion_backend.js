/* Formularios de acceso conectados a la API. El catálogo se carga en catalogo_loading.js. */
(() => {
    'use strict';
    document.addEventListener('auth:submit', async event => {
        event.preventDefault();
        const { action, data, form } = event.detail;
        const status = document.getElementById('authStatus');
        const button = form.querySelector('[type="submit"]');
        if (button.disabled) return;
        button.disabled = true;
        status.textContent = 'Procesando tu solicitud…'; status.hidden = false;
        try {
            if (action === 'login') {
                await window.SandwichApi.login({ email: data['auth-login-email'], password: data['auth-login-password'] });
                form.elements.namedItem('auth-login-password').value = '';
                status.textContent = 'Sesión iniciada.';
                document.dispatchEvent(new Event('auth:session-changed'));
                window.bootstrap?.Modal.getInstance(document.getElementById('perfilModal'))?.hide();
            } else if (action === 'register') {
                const field = name => data[`auth-register-${name}`];
                await window.SandwichApi.register({ run: field('run'), name: field('name'), birthDate: field('birthdate'), sex: { femenino: 'female', masculino: 'male', no_informado: 'not_specified' }[field('sex')], email: field('email'), phone: '+56' + field('phone'), password: field('password'), address: { street: field('address'), commune: field('commune'), province: field('province'), region: field('region') } });
                form.elements.namedItem('auth-register-password').value = '';
                status.textContent = 'Cuenta registrada y pendiente de verificación. El servicio de correo del proyecto aún debe activarse.';
            } else {
                const response = await window.SandwichApi.recoverPassword(data['auth-reset-email']);
                status.textContent = response.data.message;
            }
        } catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
    });
})();
