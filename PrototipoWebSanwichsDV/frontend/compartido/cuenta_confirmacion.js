// Permite mostrar las contraseñas y comprobar que ambos campos coincidan.
(() => {
    'use strict';
    const form = document.getElementById('accountConfirmationForm');
    const password = document.getElementById('newPassword');
    const confirmation = document.getElementById('confirmPassword');
    const toggle = document.getElementById('togglePasswords');
    const message = document.getElementById('passwordMatchError');
    if (!form || !password || !confirmation || !toggle || !message) return;

    toggle.hidden = false;
    toggle.addEventListener('click', () => {
        const show = password.type === 'password';
        password.type = confirmation.type = show ? 'text' : 'password';
        toggle.textContent = show ? 'Ocultar contraseñas' : 'Mostrar contraseñas';
        toggle.setAttribute('aria-pressed', String(show));
    });

    function comparePasswords() {
        const mismatch = confirmation.value !== '' && password.value !== confirmation.value;
        const error = mismatch ? 'Las contraseñas no coinciden.' : '';
        confirmation.setCustomValidity(error);
        confirmation.setAttribute('aria-invalid', String(mismatch));
        message.textContent = error;
        message.hidden = !mismatch;
        return !mismatch;
    }
    password.addEventListener('input', comparePasswords);
    confirmation.addEventListener('input', comparePasswords);
    form.addEventListener('submit', event => {
        if (!comparePasswords()) {
            event.preventDefault();
            confirmation.reportValidity();
            confirmation.focus();
        }
    });
})();
