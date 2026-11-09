// Comprueba que el resumen del carrito y los reintentos de pago mantengan el pedido correcto.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {load} from 'cheerio';
import {webcrypto,randomUUID} from 'node:crypto';
const id=n=>n.toString(16).padStart(24,'0');
const cart=[10950,11950,1500,1500,6800].map((price,index)=>({productId:id(index+1),name:'Producto '+index,price,quantity:1,unitsPerItem:1,image:''}));
const oldOrder={id:id(20),number:'PED-ANTERIOR',status:'pending_payment',items:cart.slice(0,2).map(item=>({...item,unitPrice:item.price,discount:0,lineTotal:item.price})),totals:{subtotal:22900,discount:0,total:22900},delivery:{method:'pickup',fee:0},payment:{status:'pending'}};
const flow=()=>({userId:id(30),orderId:id(20),quoteId:id(21),orderKey:randomUUID(),paymentKey:randomUUID(),stage:'payment'});
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
async function checkout({items=cart,pending=flow(),previous,summary,failSummary=false,tracking=false,paymentFailures=[]}={}) {
  const html=load(await fs.readFile(new URL('../../frontend/cliente/checkout.html',import.meta.url),'utf8'));
  const ids=new Set(html('[id]').toArray().map(node=>html(node).attr('id')));
  if(tracking) for(const id of ['checkoutOrderSummary','checkoutOrderNumber','checkoutOrderState','checkoutPaymentState','checkoutSummaryWarning','checkoutSummaryRefresh'])ids.add(id);
  const controls=new Map(),values=new Map(),calls={quotes:[],payments:[],creates:0,reloads:0};
  class Control extends EventTarget {
    constructor(){super();this.value='';this.hidden=false;this.disabled=false;this.children=[];this.classList={toggle(){}};this.text='';}
    append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=nodes;this.text='';}
    set textContent(value){this.text=String(value);this.children=[];}get textContent(){return this.text+this.children.map(child=>child.textContent||'').join('');}
    setAttribute(){}setCustomValidity(){}querySelectorAll(){return [];}reportValidity(){return true;}focus(){}
  }
  const get=id=>{if(!ids.has(id))return null;if(!controls.has(id))controls.set(id,new Control());return controls.get(id);};
  get('checkoutForm').elements={deliveryMethod:{value:'pickup'},deliveryAddressMode:{value:'account'},paymentMethod:{value:'webpay'}};
  get('pickupBranch').value='recoleta';
  const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
  const window=new EventTarget();window.location={reload:()=>calls.reloads++};
  const document=new EventTarget();document.getElementById=get;document.createElement=()=>new Control();document.querySelector=()=>new Control();
  const location={origin:'http://127.0.0.1:3000',assign:url=>{calls.destination=url;}};
  window.SandwichLocation={mount:()=>({clear(){},invalidate(){},read:()=>null})};
  window.SandwichApi={
    session:async()=>({authenticated:true,user:{id:id(30),role:'client',name:'Prueba',address:{street:'Calle 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana'}}}),
    catalogContext:async()=>({data:{branches:[{id:id(40),slug:'recoleta',name:'Recoleta',pickupEnabled:true,deliveryEnabled:true,address:{street:'Calle 450',commune:'Recoleta'}}]}}),
    orderSummary:async()=>{if(failSummary)throw Error('Sin conexión');return summary?await summary():{data:oldOrder,warnings:[]};},
    quote:async body=>{calls.quotes.push(body);return {data:{quoteId:id(22),expiresAt:new Date(Date.now()+600000).toISOString(),items:items.map(item=>({productId:item.productId,name:item.name,quantity:item.quantity*(item.unitsPerItem||1),unitPrice:item.price,lineTotal:item.quantity*item.price})),subtotal:items.reduce((sum,item)=>sum+item.price*item.quantity,0),discount:0,total:items.reduce((sum,item)=>sum+item.price*item.quantity,0),delivery:{method:'pickup',fee:0}}};},
    newKey:randomUUID,createOrder:async()=>{calls.creates++;throw Error('No crear pedidos en esta prueba');},
    startPayment:async(orderId,method,key)=>{calls.payments.push({orderId,key});if(paymentFailures.length)throw Object.assign(new Error('Pago pendiente'),{code:paymentFailures.shift()});return {data:{action:{type:'redirect',url:location.origin+'/integrations/webpay/'+orderId}}};}
  };
  const context=vm.createContext({window,document,sessionStorage:storage,location,Event,URL,Intl,crypto:webcrypto,TextEncoder,Option:class{constructor(text,value){this.text=text;this.value=value;}}});
  vm.runInContext(await fs.readFile(new URL('../../frontend/cliente/carrito_checkout.js',import.meta.url),'utf8'),context);
  window.SandwichCart.save(items);if(pending)storage.setItem('sandwichdv.checkoutFlow',JSON.stringify(pending));if(previous)storage.setItem('sandwichdv.checkoutPreviousFlow',JSON.stringify(previous));
  vm.runInContext(await fs.readFile(new URL('../../frontend/cliente/checkout.js',import.meta.url),'utf8'),context);
  vm.runInContext(await fs.readFile(new URL('../../frontend/cliente/checkout_integracion.js',import.meta.url),'utf8'),context);
  await flush();return {window,get,storage,calls};
}

test('Checkout: carrito de cinco productos conserva sus filas y total al encontrar pedido anterior de dos',async()=>{
  const {window,get,storage,calls}=await checkout({tracking:true});
  assert.equal(get('checkoutItems').children.length,5);assert.equal(get('checkoutItemCount').textContent,'5 productos');assert.match(get('checkoutTotal').textContent,/32.700/);
  assert.equal(storage.getItem('sandwichdv.checkoutFlow'),null);assert.equal(JSON.parse(storage.getItem('sandwichdv.checkoutPreviousFlow')).orderId,oldOrder.id);
  assert.equal(get('checkoutSubmit').textContent,'Consultar total');
  await window.SandwichCheckout.submit();assert.equal(calls.quotes[0].items.length,5);assert.equal(calls.payments.length,0);assert.equal(calls.creates,0);
  get('checkoutSummaryRefresh').dispatchEvent(new Event('click'));await flush();assert.equal(get('checkoutItems').children.length,5);assert.match(get('checkoutTotal').textContent,/32.700/);
});
test('Checkout: carrito sin cambios retoma el mismo pedido y clave de pago',async()=>{
  const pending=flow(),{window,get,storage,calls}=await checkout({items:cart.slice(0,2),pending});
  assert.equal(get('checkoutItems').children.length,2);assert.equal(get('checkoutItemCount').textContent,'2 productos');assert.equal(JSON.parse(storage.getItem('sandwichdv.checkoutFlow')).cartSignature,window.SandwichCart.signature());
  await window.SandwichCheckout.submit();assert.equal(calls.payments[0].orderId,pending.orderId);assert.equal(calls.payments[0].key,pending.paymentKey);assert.equal(calls.creates,0);assert.equal(calls.quotes.length,0);
});
test('Checkout: cambio de cantidad invalida el intento guardado aunque los productos sean los mismos',async()=>{
  const pending=flow(),original=await checkout({items:cart.slice(0,2),pending});
  const saved=JSON.parse(original.storage.getItem('sandwichdv.checkoutFlow'));
  const modified=[{...cart[0],quantity:4},cart[1]],updated=await checkout({items:modified,pending:saved});
  assert.equal(updated.window.SandwichCheckout.pending,false);assert.equal(updated.get('checkoutItemCount').textContent,'5 productos');
  await updated.window.SandwichCheckout.submit();assert.equal(updated.calls.quotes[0].items[0].quantity,4);assert.equal(updated.calls.payments.length,0);
});
test('Checkout: una respuesta antigua en curso no inicia el pago del carrito cambiado',async()=>{
  let resolve;const promise=new Promise(done=>resolve=done);
  const setup=await checkout({summary:()=>promise});const submitted=setup.window.SandwichCheckout.submit();assert.equal(setup.calls.quotes.length,0);
  resolve({data:oldOrder,warnings:[]});await submitted;assert.equal(setup.calls.quotes[0].items.length,5);assert.equal(setup.calls.payments.length,0);
});
test('Checkout: volver desde caché tras editar el carrito solicita una carga actualizada',async()=>{
  const {window,calls}=await checkout({pending:null});window.SandwichCart.save(cart.slice(0,1));
  const event=new Event('pageshow');Object.defineProperty(event,'persisted',{value:true});window.dispatchEvent(event);assert.equal(calls.reloads,1);
});
test('Checkout: fallo al consultar pedido anterior no bloquea cotizar el carrito nuevo',async()=>{
  const pending={...flow(),cartSignature:'otro carrito'},setup=await checkout({pending,failSummary:true});
  await setup.window.SandwichCheckout.submit();assert.equal(setup.calls.quotes[0].items.length,5);assert.equal(setup.calls.payments.length,0);
});

test('Checkout: el HTML actual sin bloque de seguimiento carga sucursales y permite cotizar desde el formulario',async()=>{
  const {window,get,calls}=await checkout({pending:null});assert.equal(get('checkoutSummaryRefresh'),null);
  assert.equal(get('deliveryBranch').children.length,2);assert.equal(get('pickupBranch').children.length,2);
  assert.match(get('deliveryBranch').children[1].text,/Recoleta.*Calle 450/);
  assert.equal(typeof window.SandwichCheckout.submit,'function');assert.equal(get('checkoutSubmit').textContent,'Consultar total');
  get('checkoutForm').dispatchEvent(new Event('submit',{cancelable:true}));await flush();
  assert.equal(calls.quotes.length,1);assert.equal(get('checkoutSubmit').textContent,'Confirmar pedido e ir a Webpay');
});
test('Checkout: el HTML actual sin seguimiento permite continuar un pago existente',async()=>{
  const pending=flow(),{get,calls}=await checkout({items:cart.slice(0,2),pending});
  assert.equal(get('checkoutOrderSummary'),null);
  get('checkoutForm').dispatchEvent(new Event('submit',{cancelable:true}));await flush();
  assert.equal(calls.payments.length,1);assert.equal(calls.payments[0].orderId,pending.orderId);assert.match(calls.destination,/\/integrations\/webpay\//);
});

test('Checkout: un intento cerrado renueva una sola vez la clave y conserva el pedido',async()=>{
  const pending=flow(),setup=await checkout({items:cart.slice(0,2),pending,paymentFailures:['PAYMENT_ATTEMPT_CLOSED']});
  await setup.window.SandwichCheckout.submit();assert.equal(setup.calls.payments.length,2);assert.equal(setup.calls.payments[0].key,pending.paymentKey);assert.notEqual(setup.calls.payments[1].key,pending.paymentKey);
  assert.equal(setup.calls.payments[1].orderId,pending.orderId);assert.equal(setup.calls.creates,0);assert.equal(JSON.parse(setup.storage.getItem('sandwichdv.checkoutFlow')).paymentKey,setup.calls.payments[1].key);
});
test('Checkout: un resultado incierto conserva la misma clave y no repite automáticamente el pago',async()=>{
  const pending=flow(),setup=await checkout({items:cart.slice(0,2),pending,paymentFailures:['PAYMENT_VERIFICATION_PENDING']});
  await setup.window.SandwichCheckout.submit();assert.equal(setup.calls.payments.length,1);assert.equal(setup.calls.creates,0);assert.equal(JSON.parse(setup.storage.getItem('sandwichdv.checkoutFlow')).paymentKey,pending.paymentKey);
});

test('Checkout: intento antiguo sin método persistido recupera un conflicto de método con otra clave',async()=>{
  const pending=flow(),setup=await checkout({items:cart.slice(0,2),pending,paymentFailures:['IDEMPOTENCY_CONFLICT']});
  await setup.window.SandwichCheckout.submit();assert.equal(setup.calls.payments.length,2);assert.notEqual(setup.calls.payments[0].key,setup.calls.payments[1].key);assert.equal(setup.calls.creates,0);
});
