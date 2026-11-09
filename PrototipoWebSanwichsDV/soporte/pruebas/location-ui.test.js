// Comprueba los controles para validar y seleccionar una dirección en la página.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { load } from 'cheerio';
async function widget({required=false}={}) {
  const elements=new Map(),requests=[];
  class Control extends EventTarget {
    constructor(){super();this.value='';this.checked=false;this.disabled=false;this.textContent='';this.children=[];}
    replaceChildren(){this.children=[];this.value='';} append(item){this.children.push(item);}
  }
  const container=new EventTarget();container.classList={add(){}};
  Object.defineProperty(container,'innerHTML',{set(value){const $=load(value);$('[id]').each((_,node)=>elements.set($(node).attr('id'),new Control()));}});
  container.querySelector=selector=>elements.get(selector.slice(1));
  const window={SandwichApi:{validateAddress:address=>new Promise((resolve,reject)=>requests.push({address,resolve,reject}))}};
  vm.runInNewContext(await fs.readFile(new URL('../../frontend/compartido/ubicacion.js',import.meta.url),'utf8'),{window,Event,document:{createElement:()=>new Control()}});
  const point=window.SandwichLocation.mount(container,{prefix:'test-point',required,getAddress:()=>({street:'Calle 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana'})});
  return {point,requests,get:name=>elements.get('test-point-'+name)};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const candidate={validationId:'a'.repeat(64),label:'Calle 123, Recoleta'};
test('Dirección UI: consulta solo al pulsar y exige confirmar la dirección encontrada',async()=>{
  const {point,requests,get}=await widget({required:true});assert.equal(requests.length,0);assert.throws(()=>point.read());
  get('validate').dispatchEvent(new Event('click'));assert.equal(requests.length,1);
  requests[0].resolve({data:{candidates:[candidate]}});await flush();assert.throws(()=>point.read());
  get('confirm').checked=true;assert.equal(point.read().validationId,candidate.validationId);assert.equal(point.read().coordinates,undefined);
});
test('Dirección UI: cambiar dirección o sesión descarta la respuesta de búsqueda anterior',async()=>{
  const {point,requests,get}=await widget();get('validate').dispatchEvent(new Event('click'));point.invalidate();
  requests[0].resolve({data:{candidates:[candidate]}});await flush();assert.equal(point.read(),null);
  get('validate').dispatchEvent(new Event('click'));point.set({...candidate,street:'Calle 123',validationLabel:candidate.label,validationConfirmed:true});
  requests[1].resolve({data:{candidates:[{...candidate,validationId:'b'.repeat(64)}]}});await flush();assert.equal(point.read().validationId,candidate.validationId);
  point.clear(false);assert.equal(point.read(),null);
});
test('Dirección UI: los resultados se muestran como texto y el fallo permite volver a buscar',async()=>{
  const {point,requests,get}=await widget();get('validate').dispatchEvent(new Event('click'));
  requests[0].reject(new Error('Proveedor temporalmente no disponible'));await flush();assert.equal(get('validate').disabled,false);assert.equal(point.read(),null);
  get('validate').dispatchEvent(new Event('click'));requests[1].resolve({data:{candidates:[{...candidate,label:'<img onerror=alert(1)>'}]}});await flush();
  assert.equal(get('candidate').children[1].textContent,'<img onerror=alert(1)>');
  get('confirm').checked=true;assert.equal(point.read().validationConfirmed,true);point.invalidate();assert.equal(point.read(),null);
});
