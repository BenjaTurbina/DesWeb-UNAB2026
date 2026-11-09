// Formularios de acceso conectados a la API. El catálogo se carga en catalogo_loading.js.
(() => {
    'use strict';
    const modal=document.getElementById('perfilModal');
    if(!modal) return;
    const get=id=>document.getElementById(id);
    let verificationId=null,verificationEmail='',deliveryState='queued',resendUntil=0,pollTimer,tickTimer,polls=0,version=0,verificationBusy=false;
    const stop=()=>{clearTimeout(pollTimer);clearInterval(tickTimer);};
    // Actualiza la espera del botón para reenviar el código de correo.
    function controls() {
        const seconds=Math.max(0,Math.ceil((resendUntil-Date.now())/1000));
        get('authVerificationResend').disabled=verificationBusy || !verificationId || seconds>0 || deliveryState==='waiting_configuration';
        get('authVerificationResend').textContent=seconds>0?'Reenviar en '+seconds+' s':'Enviar otro código';
    }
    function delivery(data) {
        deliveryState=data.deliveryStatus;
        resendUntil=Date.now()+(data.resendAfterSeconds ?? Math.max(0,(Date.parse(data.resendAt)-Date.now())/1000))*1000;
        const sent=deliveryState==='sent';
        get('authVerifySubmit').disabled=!sent || ['expired','locked','verified'].includes(data.state);
        get('authVerificationMessage').textContent=data.state==='expired'?'El código venció. Solicita otro para continuar.':data.state==='locked'?'Se agotaron los intentos. Solicita otro código.':sent?'El servidor de correo aceptó el envío. Revisa tu bandeja de entrada y spam. El código dura diez minutos.':deliveryState==='waiting_configuration'?'Tu cuenta está guardada. El envío de correo todavía no está habilitado.':deliveryState==='retry'?'No se confirmó el envío. Estamos reintentándolo; aún no necesitas escribir un código.':'Tu cuenta está guardada. Estamos preparando el envío del código.';
        controls();
    }
    // Consulta el estado del envío mientras el código sigue pendiente.
    async function refresh() {
        const current=version,id=verificationId;if(!id) return;
        try {
            const response=await window.SandwichApi.emailVerificationStatus(id);
            if(current!==version) return;delivery(response.data);
            if(response.data.state==='verified') {clearVerification();window.SandwichAuth.setView('login');get('authStatus').textContent='Correo verificado. Ya puedes iniciar sesión.';get('authStatus').hidden=false;return;}
            if(['queued','retry'].includes(response.data.deliveryStatus) && response.data.state==='pending' && polls++<10) pollTimer=setTimeout(refresh,2000);
        } catch(error) {if(current===version) {get('authVerificationMessage').textContent=error.message;if(error.status===410 || error.status===400) {clearVerification();get('authVerifySubmit').disabled=true;controls();}}}
    }
    // Guarda la referencia de verificación y muestra el formulario del código.
    function openVerification(verification,email) {
        stop();version++;polls=0;verificationId=verification.requestId;verificationEmail=email;
        try {sessionStorage.setItem('sandwichdv:email-verification',JSON.stringify({requestId:verificationId,email}));} catch {}
        window.SandwichAuth.setView('verify');get('auth-verify-code').value='';delivery(verification);refresh();tickTimer=setInterval(controls,1000);
    }
    function clearVerification() {stop();version++;verificationId=null;verificationEmail='';try {sessionStorage.removeItem('sandwichdv:email-verification');} catch {}}
    get('authVerificationResend').addEventListener('click',async()=>{
        if(!verificationId || verificationBusy) return;verificationBusy=true;get('authVerificationResend').disabled=true;
        try {const response=await window.SandwichApi.resendEmailVerification(verificationId);openVerification(response.data.verification,verificationEmail);}
        catch(error) {get('authVerificationMessage').textContent=error.message;}
        finally {verificationBusy=false;controls();}
    });
    get('authVerificationRefresh').addEventListener('click',()=>{clearTimeout(pollTimer);polls=0;refresh();});
    document.addEventListener('auth:view-changed',event=>{if(event.detail.view!=='verify') {stop();version++;}});
    modal.addEventListener('hidden.bs.modal',()=>{stop();version++;get('auth-verify-code').value='';});
    // Envía el formulario elegido y muestra la respuesta o los errores del servidor.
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
                const response=await window.SandwichApi.register({ run: field('run'), name: field('name'), birthDate: field('birthdate'), sex: { femenino: 'female', masculino: 'male', no_informado: 'not_specified' }[field('sex')], email: field('email'), phone: '+56' + field('phone'), password: field('password'), address: { street: field('address'), commune: field('commune'), province: field('province'), region: field('region') } });
                form.elements.namedItem('auth-register-password').value = '';
                openVerification(response.data.verification,field('email'));
            } else if(action==='verify') {
                const response=await window.SandwichApi.confirmEmailVerification(verificationId,data['auth-verify-code']);
                clearVerification();window.SandwichAuth.setView('login');status.textContent=response.data.message;status.hidden=false;
            } else {
                const response = await window.SandwichApi.recoverPassword(data['auth-reset-email']);
                status.textContent = response.data.message;
            }
        } catch (error) {
            if(action==='login' && error.code==='ACCOUNT_NOT_READY') {
                try {
                    let saved;try {saved=JSON.parse(sessionStorage.getItem('sandwichdv:email-verification'));} catch {}
                    if(saved?.email===data['auth-login-email']) {openVerification({requestId:saved.requestId,deliveryStatus:'queued',resendAt:new Date().toISOString()},saved.email);}
                    else {const response=await window.SandwichApi.requestEmailVerification({email:data['auth-login-email'],password:data['auth-login-password']});openVerification(response.data.verification,data['auth-login-email']);}
                    form.elements.namedItem('auth-login-password').value='';return;
                } catch(verificationError) {error=verificationError;}
            }
            if(action==='verify') {get('auth-verify-code').value='';if(['VERIFICATION_LOCKED','VERIFICATION_EXPIRED'].includes(error.code)) refresh();}
            const details = window.SandwichAuth?.showErrors(form, error.fields) || [];
            status.textContent = details.length ? details.join(' ') : error.message;
        }
        finally { button.disabled = false; }
    });
})();
