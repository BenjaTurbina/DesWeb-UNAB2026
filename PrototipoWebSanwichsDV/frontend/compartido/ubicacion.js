// La dirección se valida en el servidor; nunca se solicita el GPS del dispositivo.
(() => {
    'use strict';
    // Prepara los controles para validar una dirección y elegir un resultado.
    function mount(container,{prefix,kind='auth',required=false,getAddress}={}) {
        if(!container || !/^[a-z][a-z\d-]*$/i.test(prefix) || typeof getAddress!=='function') throw new Error('No se pudo preparar la validación de dirección.');
        container.classList.add('delivery-location');
        const field=kind==='checkout'?'checkout-field':'auth-field';
        container.innerHTML=`<p class="location-description">Valida la calle y número para comprobar la cobertura de delivery. Solo se envían la dirección, comuna, provincia y región a Geoapify.</p><div class="location-actions"><button type="button" class="location-button" id="${prefix}-validate">Validar dirección</button><button type="button" class="location-button" id="${prefix}-clear">Quitar validación</button></div><div class="${field}"><label for="${prefix}-candidate">Dirección encontrada</label><select id="${prefix}-candidate" disabled><option value="">Valida tu dirección para ver los resultados</option></select></div><label class="location-confirm"><input id="${prefix}-confirm" type="checkbox" disabled>Confirmo que la dirección encontrada corresponde a mi lugar de entrega.</label><p id="${prefix}-status" class="location-status" role="status">${required?'Valida y confirma la dirección antes de cotizar el delivery.':'Puedes guardar tus datos y validar la dirección antes de pedir delivery.'}</p><small>Direcciones: <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer">Geoapify</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></small>`;
        const get=name=>container.querySelector('#'+prefix+'-'+name),candidate=get('candidate'),confirmed=get('confirm'),status=get('status'),button=get('validate');
        let candidates=[],generation=0;
        const emit=()=>container.dispatchEvent(new Event('input',{bubbles:true}));
        function cancel() {generation++;button.disabled=false;}
        function render() {
            candidate.replaceChildren();
            for(const item of [{validationId:'',label:'Selecciona la dirección encontrada'},...candidates]) {
                const option=document.createElement('option');option.value=item.validationId;option.textContent=item.label;candidate.append(option);
            }
            candidate.value='';candidate.disabled=!candidates.length;confirmed.checked=false;confirmed.disabled=!candidates.length;
        }
        function clear(announce=true) {cancel();candidates=[];render();if(announce) {status.textContent='Validación eliminada. Puedes validar otra dirección.';emit();}}
        function set(address) {
            clear(false);
            if(address?.validationId && address.validationConfirmed===true) {
                candidates=[{validationId:address.validationId,label:address.validationLabel || address.street}];render();candidate.value=address.validationId;confirmed.checked=true;
                status.textContent='Dirección validada. La cobertura se comprobará con el local seleccionado.';
            } else status.textContent='Esta dirección necesita validarse antes de usar delivery.';
        }
        // Descarta la validación anterior si cambian los datos de la dirección.
        function invalidate() {clear(false);status.textContent='La dirección cambió. Vuelve a validarla antes de pedir delivery.';}
        candidate.addEventListener('change',()=>{confirmed.checked=false;emit();});
        confirmed.addEventListener('change',emit);
        get('clear').addEventListener('click',()=>clear());
        button.addEventListener('click',async()=>{
            const current=++generation;button.disabled=true;status.textContent='Buscando la dirección…';candidates=[];render();emit();
            try {
                const address=getAddress();
                if(!['street','commune','province','region'].every(key=>typeof address[key]==='string' && address[key].trim())) throw new Error('Completa calle y número, comuna, provincia y región antes de validar.');
                const response=await window.SandwichApi.validateAddress(address);
                if(current!==generation) return;
                candidates=response.data.candidates;render();
                if(candidates.length===1) candidate.value=candidates[0].validationId;
                status.textContent='Revisa la dirección encontrada y confirma que corresponde al lugar de entrega.';
            } catch(error) {if(current===generation) status.textContent=error.message || 'No se pudo validar la dirección.';}
            finally {if(current===generation) button.disabled=false;}
        });
        // Entrega la ubicación seleccionada para que el servidor compruebe la cobertura.
        function read() {
            const selected=candidates.find(item=>item.validationId===candidate.value);
            if(!required && !candidates.length) return null;
            if(!selected || !confirmed.checked) throw new Error('Valida la dirección y confirma el resultado encontrado antes de continuar.');
            return {validationId:selected.validationId,validationConfirmed:true,validationLabel:selected.label};
        }
        return Object.freeze({read,set,clear,invalidate,cancel});
    }
    window.SandwichLocation=Object.freeze({mount});
})();
