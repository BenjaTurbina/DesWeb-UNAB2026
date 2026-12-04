import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { z } from 'zod';
import { routes } from '../../backend/routes.js';
import { accountRoutes } from '../../backend/account/routes.js';
import { contextRoutes } from '../../backend/systems/context-routes.js';
import { serviceOwner } from '../../backend/systems/registry.js';
import { registration, productEditable, quoteInput, userEditable, filters, id, date, address, text, password, email } from '../../backend/lib/validation.js';
import { sections, contractEntries, models, ids, correlation, now, reusableExamples } from './contract-data.js';

// Generación de documentación, sin arrancar servidores, abrir MongoDB ni llamar
// a proveedores. Los métodos/rutas/roles se obtienen del registro real.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = path.join(root, 'soporte', 'documentacion', 'contratos');
const operations = [...routes, ...accountRoutes, ...contextRoutes];
const registered = new Map(operations.map(([id,method,route,,policy])=>[id,{method:method.toUpperCase(),route,policy,system:serviceOwner(id)}]));
const byId = new Map(contractEntries.map(entry=>[entry.id,entry]));
if (byId.size !== contractEntries.length || registered.size !== byId.size || [...registered.keys()].some(id=>!byId.has(id))) throw Error('La documentación debe cubrir exactamente todas las operaciones registradas, sin duplicados.');

const png = (await sharp({create:{width:1,height:1,channels:3,background:'#e9ad35'}}).png().toBuffer()).toString('base64');
const clean = value => Array.isArray(value) ? value.map(clean) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key,item])=>[key,clean(item)])) : value === '@PNG_FIXTURE' ? png : value;
const tableCell = value => String(value ?? '').replaceAll('|','\\|').replaceAll('\n',' ');
const json = value => '```json\n'+JSON.stringify(value,null,2)+'\n```\n';
const table = (headers,rows) => ['| '+headers.join(' | ')+' |','|'+headers.map(()=>'---').join('|')+'|',...rows.map(row=>'| '+row.map(tableCell).join(' | ')+' |')].join('\n')+'\n';
const schemaFor = {
  S02:z.strictObject({email,password}), S04:registration, S05:z.strictObject({email}), S06:quoteInput,
  S07:z.strictObject({quoteId:id}), S08:z.strictObject({orderId:id,paymentMethod:z.enum(['card','webpay'])}),
  S10:productEditable, S11:productEditable, S12:z.strictObject({email}), S13:z.strictObject({providerEventId:text(1,200),providerToken:z.string().min(1).max(2048)}),
  S16:userEditable, S17:userEditable, S18:z.strictObject({reason:text(5,300)}),
  S22:z.strictObject({branchId:id,productId:id,delta:z.number().int().min(-10000).max(10000).refine(value=>value!==0)}),
  A01:z.strictObject({name:text(3,100),address:address.optional()}), A06:z.strictObject({email,password}),
  A07:z.strictObject({code:z.string().regex(/^\d{6}$/)}),
  A13:registration.omit({password:true}).extend({active:z.boolean().default(true)}), A14:registration.omit({password:true}).extend({active:z.boolean().default(true)})
};
const querySchemas = {S01:filters.products,S09:filters.reports,S15:filters.users,S19:filters.dispatch,S21:z.strictObject({branchId:id})};
let checkedBodies = 0, checkedQueries = 0;
const sourceFiles = await fs.readdir(path.join(root,'backend','services'),{recursive:true});
function implementation(entry) {
  if(entry.id.startsWith('S')) return 'backend/services/'+sourceFiles.find(file=>path.basename(file).startsWith(entry.id.toLowerCase()+'-')).replaceAll('\\','/');
  if(['A01','A05'].includes(entry.id)) return 'backend/account/profile.js';
  if(['A02','A03','A04'].includes(entry.id)) return 'backend/account/cards.js';
  if(['A06','A07','A08','A09'].includes(entry.id)) return 'backend/account/email-verification.js';
  if(entry.id==='A10') return 'backend/geocoding/service.js';
  if(entry.id.startsWith('A')) return 'backend/account/clients.js';
  if(entry.id==='C03') return 'backend/cashier/consultar-caja.js';
  if(entry.id==='C08') return 'backend/gateway/kitchen-stream.js';
  if(entry.id==='C10') return 'backend/domain/complete-delivery.js';
  return 'backend/systems/context-routes.js';
}
function access(entry,policy) {
  if(entry.id==='S01') return 'Público; scope=admin requiere administrator/owner.';
  if(policy.access==='technical') return `Solo red privada: identidad ${policy.caller}, propósito ${policy.purpose}.`;
  if(policy.access==='cashier-or-service') return 'cashier sobre venta propia; alternativa privada billing con propósito receipt.';
  if(policy.roles) return policy.roles.join(', ')+'. '+(entry.id==='C02'?'Solo propietario.':'Ver alcance y reglas de esta ficha.');
  if(policy.access==='anonymous') return 'Sin cuenta habilitada iniciada; admite sesión anónima con CSRF.';
  if(policy.access==='optional-client') return 'Visitante o client habilitado.';
  return 'Público de red; identidad opcional. Las mutaciones exigen CSRF.';
}
function inputFields(entry) {
  const result=[...entry.fields];
  for(const [name,type,required,validation,classification] of models[entry.model] || []) result.push({location:'body',name:entry.model==='EmptyBody'?'(objeto completo)':name,type,required,validation,classification});
  if(entry.policy.roles || entry.policy.access==='cashier-or-service' || !['GET','HEAD'].includes(entry.method) && entry.policy.access!=='technical' || ['S01','S03'].includes(entry.id)) {
    result.push({location:'cookie',name:'sid',type:'string opaca HttpOnly',required:Boolean(entry.policy.roles || entry.policy.access==='cashier-or-service' || !['GET','HEAD'].includes(entry.method)),validation:entry.id==='S01'?'Obligatoria para scope=admin; opcional para catálogo público. Gestionada por el navegador.':entry.id==='S03'?'Opcional; si falta sesión se crea una anónima.':'Sesión actual, anónima o autenticada según la política. En S14 se describe la variante de navegador.',classification:'credencial de sesión'});
  }
  if(!['GET','HEAD'].includes(entry.method)) {
    result.push({location:'header',name:'Content-Type',type:'string',required:true,validation:'application/json en los ejemplos de API.',classification:'metadato de transporte'});
    if(entry.policy.access==='technical') {
      result.push({location:'header',name:'Authorization',type:'Bearer',required:true,validation:`Credencial privada de propósito ${entry.policy.purpose}, además de mTLS/JWT técnico; no una cookie de cliente.`,classification:'secreto de integración'});
    } else {
      result.push({location:'header',name:'Origin',type:'origin',required:true,validation:'Debe coincidir con APP_ORIGIN.',classification:'metadato de transporte'});
      result.push({location:'header',name:'X-CSRF-Token',type:'string',required:true,validation:'CSRF de la sesión actual emitido por S03/S02/A05.',classification:'credencial de sesión'});
    }
  }
  if(['S07','S08','S14'].includes(entry.id)) result.push({location:'header',name:'Idempotency-Key',type:'UUID v4',required:true,validation:'Nueva clave por intención; misma clave y contenido para reintentar.',classification:'referencia restringida'});
  return result;
}
const catalog = [];
for(const raw of contractEntries) {
  const entry={...clean(raw),...registered.get(raw.id)};
  if(!sections[entry.section]) throw Error('Sección inválida: '+entry.id);
  if(!entry.requirements.length || !entry.screen || !entry.rules.length || !entry.tests.length) throw Error('Ficha incompleta: '+entry.id);
  const source=implementation(entry); await fs.access(path.join(root,source));
  for(const test of entry.tests) await fs.access(path.join(root,test));
  for(const match of entry.route.matchAll(/:([A-Za-z]+)/g)) {
    if(!entry.fields.some(field=>field.location==='path' && field.name===match[1])) throw Error('Falta parámetro de ruta: '+entry.id);
    if(match[1]!=='requestId') id.parse(ids[match[1]]);
  }
  if(entry.model==='EmptyBody' && Object.keys(entry.body || {}).length) throw Error('El cuerpo debe estar vacío: '+entry.id);
  if(schemaFor[entry.id]) {schemaFor[entry.id].parse(entry.body);checkedBodies++;}
  if(querySchemas[entry.id]) {querySchemas[entry.id].parse(entry.query);checkedQueries++;}
  if(entry.query?.date) date.parse(entry.query.date);
  if(entry.id==='S10') {const image=await sharp(Buffer.from(entry.body.image.dataBase64,'base64')).metadata();if(image.width!==1 || image.format!=='png') throw Error('Imagen ficticia inválida.');}
  const mutation=!['GET','HEAD'].includes(entry.method),headers={Accept:entry.stream?'text/event-stream':'application/json'};
  if(entry.policy.roles || mutation && entry.policy.access!=='technical') headers.Cookie='sid=<cookie-ficticia-gestionada-por-el-navegador>';
  if(mutation) headers['Content-Type']='application/json';
  if(entry.policy.access==='technical') {
    Object.assign(headers,{Authorization:`Bearer <referencia-${entry.policy.purpose}-configurada-en-servidor>`,'X-Sandwich-Caller':entry.policy.caller,'X-Sandwich-Service-Authorization':'Bearer <jwt-tecnico-ficticio-de-alcance-limitado>'});
  } else if(mutation) Object.assign(headers,{Origin:'http://127.0.0.1:3000','X-CSRF-Token':'<csrf-ficticio-de-la-sesion-actual>'});
  if(['S07','S08','S14'].includes(entry.id)) headers['Idempotency-Key']='71c5ad6d-8b50-4b1e-9da8-c103efef2626';
  if(entry.stream) headers['Last-Event-Id']='6';
  const concrete=entry.route.replace(/:([A-Za-z]+)/g,(_match,name)=>ids[name]),query=new URLSearchParams(entry.query).toString();
  const exampleRequest={method:entry.method,url:'/api/v1'+concrete+(query?'?'+query:''),headers,...(entry.body!==undefined?{body:entry.body}:{})};
  const data={data:entry.output,...(entry.meta?{meta:entry.meta}:{}),requestId:correlation};
  const outputFields=entry.stream?[['event_id','string','Cursor del evento; no es UUID de correlación.'],['type','string','RESET/ORDER_PAID/ORDER_CANCELLED/ORDER_DELIVERED, según evento.'],['order_id, branch_id, number','strings','Referencias operativas; pueden omitirse en RESET.']]:Object.entries(Array.isArray(entry.output)?{data:entry.output}:entry.output || {}).map(([key,value])=>[Array.isArray(entry.output)?'data':'data.'+key,value===null?'null o estructura descrita en reglas':Array.isArray(value)?'array':typeof value,'Ver ejemplo JSON y reglas; los campos internos no forman parte del DTO.']);
  catalog.push({...entry,source,access:access(entry,entry.policy),inputFields:inputFields(entry),outputFields,exampleRequest,exampleResponse:entry.stream?{status:200,headers:{'Content-Type':'text/event-stream','Cache-Control':'no-store'},body:'retry: 2000\n\nid: 7\nevent: kitchen\ndata: '+JSON.stringify({event_id:'7',type:'ORDER_PAID',order_id:ids.orderId,branch_id:ids.branchId,number:reusableExamples.order.number})+'\n\n'}:{status:entry.statuses[0],...(entry.responseHeaders?{headers:entry.responseHeaders}:{}),body:data}});
}

await fs.mkdir(directory,{recursive:true});
const banner='> Documento generado con `npm run docs:contracts`. Los datos son ficticios; los ejemplos no ejecutan solicitudes ni contienen cookies, claves o tokens reales. Fuente editorial: `soporte/herramientas/contract-data.js`; rutas, roles y responsables: código actual.\n';
for(const [sectionIndex,[slug,title]] of sections.entries()) {
  const entries=catalog.filter(entry=>entry.section===sectionIndex);
  const parts=['# '+title,'',banner,'[Índice general y convenciones](README.md) · [Modelos y validaciones compartidas](modelos.md)\n',table(['ID','Operación','Método y ruta','Acceso'],entries.map(entry=>[entry.id,`[${entry.name}](#${entry.id.toLowerCase()})`,entry.method+' /api/v1'+entry.route,entry.access]))];
  for(const entry of entries) {
    parts.push(`<a id="${entry.id.toLowerCase()}"></a>\n\n## ${entry.id} · ${entry.name}\n`,table(['Aspecto','Contrato'],[
      ['Requisito',entry.requirements.join(', ')],['Pantalla y acción',entry.screen],['Propósito',entry.purpose],['Verbo y ruta',entry.method+' /api/v1'+entry.route],['Sistema custodio',entry.system],['Acceso y alcance',entry.access],['Clasificación','Se detalla por campo; la respuesta conserva la clasificación del dato y su finalidad autorizada.'],['Respuestas de éxito',entry.statuses.join(', ')+(entry.stream?' · SSE':' · JSON')],['Código fuente',`[${entry.source}](../../../${entry.source})`]
    ]));
    parts.push('### Entrada\n',entry.inputFields.length?table(['Ubicación','Campo','Tipo','Obligatorio','Validación','Clasificación'],entry.inputFields.map(field=>[field.location,field.name,field.type,field.required?'Sí':'No',field.validation,field.classification])):'No admite cuerpo ni parámetros de consulta; solo las cabeceras de sesión/transporte que correspondan.\n');
    parts.push('### Salida y reglas\n',table(['Campo','Tipo','Alcance'],entry.outputFields),entry.rules.map(rule=>'- '+rule).join('\n')+'\n');
    parts.push('### Errores relevantes\n',entry.errors.length?table(['HTTP','Código','Condición'],entry.errors.map(error=>[error.status,error.code,error.meaning])):'Aplican los [errores comunes](README.md#errores-comunes) de entrada, sesión, rol y dependencias.\n','Además de estos casos, aplican los errores comunes de la API. Los códigos listados son relevantes, no un inventario exhaustivo de todos los fallos de infraestructura.\n');
    parts.push('### Ejemplo de solicitud\n','method/url/headers describen el transporte; solo body, cuando existe, se envía como cuerpo.\n',json(entry.exampleRequest),'### Ejemplo de respuesta\n',entry.stream?'HTTP 200, `Content-Type: text/event-stream`. No utiliza la envoltura JSON ordinaria.\n\n```text\n'+entry.exampleResponse.body+'```\n':'HTTP **'+entry.exampleResponse.status+'**.\n\n'+(entry.exampleResponse.headers?table(['Cabecera de respuesta','Ejemplo ficticio'],Object.entries(entry.exampleResponse.headers))+'\n':'')+json(entry.exampleResponse.body));
    parts.push('### Cobertura asociada\n',entry.tests.map(test=>`- [${path.basename(test)}](../../../${test})`).join('\n')+'\n','Estos enlaces identifican cobertura relacionada; no afirman que se ejecutó este ejemplo de documentación contra un proveedor real.\n');
  }
  await fs.writeFile(path.join(directory,slug+'.md'),parts.join('\n'));
}

const modelParts=['# Modelos y validaciones compartidas','',banner,'Los nombres de campo conservan la implementación. Un modelo común evita repetir la misma definición en cada ficha; sus campos forman parte del contrato de las operaciones que lo referencian. Los objetos estrictos rechazan propiedades extra. Un campo opcional de texto se omite cuando no tiene valor, en vez de enviar una cadena vacía.\n'];
for(const [name,fields] of Object.entries(models)) modelParts.push('## '+name+'\n',table(['Campo','Tipo','Obligatorio','Validación','Clasificación'],fields.map(([key,type,required,validation,classification])=>[key,type,required?'Sí':'No',validation,classification])));
modelParts.push('## Modelos de salida y cambios de estado\n','Las fichas presentan la respuesta completa del escenario de ejemplo. `data` puede ser objeto, array o null; una lista vacía no es un error. Las fechas viajan como ISO 8601 y los ID BSON como cadenas hexadecimales. Los importes son enteros CLP. Los totales y estados oficiales proceden del servidor.\n','- Producto público: id, name, description, price, category, tags, available, image.url. Producto administrativo añade visible, displayOrder, image.id y fechas.\n- Cuenta de equipo: id, name, email, role, active, activationStatus, emailVerified.\n- Perfil de sesión cliente: id, name, email, role, emailVerified, address y phone. El personal no recibe dirección de cliente.\n- Línea de pedido: productId, name, quantity, unitPrice, discount, lineTotal. La referencia de promoción se conserva internamente; `linesDTO` no la publica como campo de salida.\n- Totales: subtotal, discount, deliveryFee, total, currency.\n- Pedido: id, number, status, items, delivery, totals, receivedAt. Delivery depende de pickup/delivery y la autorización de la operación.\n- Pago: id, orderId, status, amount, currency, provider; C06 lo reduce a status/provider.\n- Tarjeta: id, brand, last4, environment, removalPending. No PAN ni CVV.\n','## Variantes de éxito que deben interpretarse\n','- S03: el ejemplo es anónimo; autenticado devuelve `authenticated=true` y el perfil autorizado.\n- S07: 201 creación; 200 reproducción idempotente.\n- S08: 201 preparado, 200 reutilizado y 202 pendiente. `action` puede ser null.\n- S13: `payment.status` puede ser pending/declined/approved; `sale` puede ser null y `preparationAllowed=false`. Un pedido anulado o entregado no vuelve a cocina.\n- S14: 202 trabajo pendiente; 200 con `{receipt:{id,number,saleId,issuedAt,documentUrl},emailDelivery:{status}}` cuando existe documento.\n- A03: `starting` y `processing` pueden devolver action=null; el usuario no debe interpretarlo como tarjeta guardada.\n- A09: state puede indicar pending, expired, locked o verified; deliveryStatus puede reflejar queued, sent, retry o waiting_configuration.\n- C06: `data=null` cuando el pedido autorizado todavía no tiene pago.\n- C09: `cancellation=null` si no existe anulación.\n- C03: receipt puede ser null; las filas y totales corresponden a la caja del cajero autenticado.\n');
await fs.writeFile(path.join(directory,'modelos.md'),modelParts.join('\n'));

const matrix=table(['ID','Requisito','Pantalla/acción','Método y ruta','Sistema','Acceso/condición'],catalog.map(entry=>[entry.id,entry.requirements.join(', '),entry.screen,entry.method+' /api/v1'+entry.route,entry.system,entry.access]));
const index=['# Catálogo de las 47 operaciones','',banner,'## Secciones\n',table(['Sección','Contenido','Operaciones'],sections.map(([slug,title],index)=>[`[${index+1}. ${title}](${slug}.md)`,catalog.filter(entry=>entry.section===index).map(entry=>entry.id).join(', '),catalog.filter(entry=>entry.section===index).length])),
'[Modelos compartidos](modelos.md) · [Catálogo estructurado JSON](catalogo-operaciones.json) · [Matriz de pruebas](trazabilidad.md) · [Guía del sistema](../sistema-actual.md)\n',
'## Alcance y convenciones\n',
'Se documentan S01–S22, A01–A15 y C01/C02/C03/C04/C06/C07/C08/C09/C10/C11: **47 operaciones**. C05 no existe en el registro actual y no se inventa para completar la numeración. Las cinco Queries GraphQL y tres métodos gRPC se describen en el [anexo de integración](integraciones.md); no se suman a estas 47 rutas.\n',
table(['ID de pantalla en estas fichas','Archivo / consumidor'],[['P01','frontend/publico/Pedir.html; URL /Pedir.html: menú, acceso y cuenta.'],['P02','frontend/cliente/checkout.html; URL /checkout.html: identificación, entrega, cotización, pedido y pago.'],['P03','frontend/administracion/admin.html; URL /admin.html: administración y despacho según rol.'],['P04','frontend/caja/caja.html; URL /caja.html: entorno del cajero.'],['T01/T02','Consumidores técnicos de correo/pago; no son pantallas del navegador.']]),
'- Base de la API del navegador: `/api/v1`. Las rutas técnicas S12/S13 solo se ejecutan en la red privada y se rechazan en el edge, aunque compartan el prefijo de contrato.\n- Visitante no significa ausencia de cookie: S03 emite una sesión anónima y un CSRF para los formularios.\n- El navegador gestiona `Cookie`/`Set-Cookie` HttpOnly. Las cabeceras Cookie de los ejemplos describen el protocolo; no se deben fijar manualmente desde JavaScript del frontend.\n- Consultas GET sin cuerpo; POST/PUT y las mutaciones DELETE de estos contratos usan JSON. PUT envía todos los campos exigidos por su modelo editable.\n- Mutaciones de navegador: Origin igual a APP_ORIGIN y X-CSRF-Token de la sesión actual. S07/S08/S14 requieren además Idempotency-Key UUID v4.\n- Red privada: mTLS 1.3, JWT técnico de alcance limitado y controles del servicio; las operaciones técnicas añaden el propósito configurado. El gateway descarta identidades internas aportadas por el navegador.\n- Las credenciales, contraseñas, RUN, correos, domicilios y referencias de verificación no se copian a logs ni ejemplos reales. Todos los valores aquí son ficticios. `example.test` no sirve para recibir correos reales.\n- Los ID de ejemplo son sintácticamente válidos, pero no prueban existencia en MongoDB. Para una prueba funcional se usan los ID y tokens emitidos por el sistema en una base de prueba.\n- El `requestId` UUID de correlación no es `verification.requestId`, que es un handle confidencial de 64 caracteres hexadecimales.\n- Las filas describen la implementación actual y decisiones del proyecto; conservar anulación administrativa no certifica cumplimiento literal de una pantalla de solicitud del cliente.\n',
'## Envoltura JSON\n',json({data:{ejemplo:'Representación autorizada'},meta:{page:1,limit:20,total:1,totalPages:1},requestId:correlation}),
'`meta` solo aparece en operaciones paginadas; no siempre está presente. La respuesta HTTP y los datos se describen separadamente en cada ficha. `queued` o HTTP 202 no significan que una integración externa terminó. C08 utiliza SSE y es la excepción a esta envoltura.\n',
'## Errores comunes\n',table(['HTTP','Situación'],[[400,'Query, path, UUID de cabecera o JSON inválido.'],[401,'Sin autenticación válida o credencial técnica no válida.'],[403,'Rol, origen, CSRF o ruta técnica no permitidos.'],[405,'Verbo no admitido para la ruta.'],[413,'Cuerpo o imagen supera el tamaño permitido.'],[415,'Tipo de contenido no admitido.'],[422,'Campos del cuerpo o reglas de entrada no válidos.'],[429,'Límite de solicitudes o cuota de la operación.'],[502,'Respuesta inválida o fallo de proveedor.'],[503,'Dependencia, integración o base no disponible; algunos casos incluyen Retry-After.'],[504,'Tiempo de espera agotado.']]),
json({error:{code:'VALIDATION_ERROR',message:'Revisa los datos de la solicitud.',fields:[{field:'body.name',code:'INVALID_FORMAT',message:'El nombre debe tener entre 3 y 100 caracteres.'}]},requestId:correlation}),
'## Matriz completa\n',matrix,
'## Verificación de esta documentación\n','`npm run docs:contracts` comprueba cobertura exacta, IDs únicos, parámetros de ruta y existencia de fuentes/pruebas enlazadas. Valida cuerpos de ejemplo con los esquemas disponibles del código y consultas con los filtros exportados; no consulta proveedores ni ejecuta compras. La evidencia funcional se ejecuta separadamente con `npm test`.\n'];
await fs.writeFile(path.join(directory,'README.md'),index.join('\n'));
await fs.writeFile(path.join(directory,'catalogo-operaciones.json'),JSON.stringify({schemaVersion:1,exampleDate:'2026-11-08',scope:'Fichas de documentación con ejemplos ficticios, sin ejecución de negocio.',operations:catalog},null,2)+'\n');
const trace=['# Trazabilidad de operaciones y pruebas','',banner,'La relación siguiente vincula cada operación con requisito, pantalla, implementación y archivos de prueba. Los archivos pueden cubrir varios contratos; esto no equivale a una prueba independiente para cada campo ni a certificación de un proveedor real.\n',table(['ID','Requisito','Pantalla/acción','Implementación','Cobertura asociada'],catalog.map(entry=>[entry.id,entry.requirements.join(', '),entry.screen,`[Código](../../../${entry.source})`,entry.tests.map(test=>`[${path.basename(test)}](../../../${test})`).join(', ')])),
'## Evidencia preservada\n','La auditoría anterior ejecutó 215 pruebas, con cero fallos, en `.local/auditoria-evaluacion2-tests.log`. Tras reorganizar el proyecto se ejecutaron 217, también sin fallos, incluidas dos comprobaciones nuevas de rutas y arranque sin soporte: [evidencia de reorganización](../evidencias/reorganizacion-2026-11-08.json). Ambos resultados corresponden al árbol de trabajo local del 8 de noviembre de 2026; pueden reproducirse con `npm test`. Generar estas fichas no realiza compras, envía correos reales ni valida direcciones reales.\n',
'Las mediciones conservadas de capacidad, políticas y checkout están descritas en [ADR-001](../adr/001-analitica-y-grpc.md). Los [resúmenes sanitizados](../evidencias/README.md) se incluyen para la entrega, junto con los comandos de reproducción. Los logs privados de `.local`, las credenciales y la base real no se adjuntan.\n'];
await fs.writeFile(path.join(directory,'trazabilidad.md'),trace.join('\n'));
console.log(JSON.stringify({documentedOperations:catalog.length,sections:sections.length,validatedRequestBodies:checkedBodies,validatedQueries:checkedQueries,mode:'Solo documentación; sin MongoDB ni proveedores.'}));
