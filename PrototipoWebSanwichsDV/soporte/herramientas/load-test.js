import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { DateTime } from 'luxon';
import { connectDatabase, transaction } from '../../backend/db.js';
import { root } from '../../backend/config.js';
import { seed, stableId } from '../../scripts/seed.js';
import { startCluster } from '../../backend/systems/cluster.js';
import { systems, systemUrls } from '../../backend/systems/registry.js';
import { createTransport, pack } from '../../backend/systems/transport.js';
import { grpcAdapter } from '../../backend/integration/grpc.js';
import { closePrivateConnections } from '../../backend/integration/private-http.js';
import { projectEvent } from '../../backend/reporting/projections.js';
import { hashPassword } from '../../backend/lib/security.js';

const flags=Object.fromEntries(process.argv.slice(2).map(value=>value.replace(/^--/,'').split('=')));
const seconds=Number(flags.seconds || 10),concurrency=Number(flags.concurrency || 8),saleCount=Number(flags.sales || 1800);
const mode=flags.mode || 'arrival';
const profile=flags.profile || 'capacity';
if(!Number.isInteger(seconds) || seconds<2 || seconds>600 || !Number.isInteger(concurrency) || concurrency<1 || concurrency>120 || !Number.isInteger(saleCount) || saleCount<1 || saleCount>20000 || !['arrival','saturation'].includes(mode) || !['capacity','policies','checkout'].includes(profile) || Object.keys(flags).some(key=>!['seconds','concurrency','sales','mode','profile'].includes(key))) throw new Error('Usa --seconds=2..600 --concurrency=1..120 --sales=1..20000 --mode=arrival|saturation --profile=capacity|policies|checkout.');
// No admite seleccionar una base existente ni usa proveedores externos.
const database=`sandwichdv_systems_test_${randomUUID().replaceAll('-','')}`,base=4600,port=4700,origin=`http://127.0.0.1:${port}`;
let connection,cluster;
const grpc=grpcAdapter('orders',base),transport=createTransport({actor:'orders',keys:{},urls:systemUrls(base)}),health=createTransport({actor:'entry',keys:{},urls:systemUrls(base)});
const report={measured:true,workload:'Sintética; no representa tráfico real. Duración y concurrencia son las configuradas.',environment:{node:process.version,platform:process.platform,arch:process.arch,cpu:os.cpus()[0].model,logicalCpus:os.availableParallelism(),totalMemoryBytes:os.totalmem()},configuration:{mode,profile,rateLimits:profile==='policies',throughputTolerancePercent:5,secondsPerScenario:seconds,concurrency,sales:saleCount,transportSecurity:'mTLS 1.3 y JWT por servicio'},scenarios:[]};
async function metrics() {
  const entries=await Promise.all([...Object.keys(systems),'storage'].map(async name=>{
    const response=await health.request(name,'/internal/health',{method:'GET',raw:true});
    return [name,(await response.json()).metrics];
  }));
  return Object.fromEntries(entries);
}
async function measure(name,action,objectiveMs,targetRps) {
  // Calentamiento excluido de las mediciones.
  for(let count=0;count<5;count++) await action();
  const before=await metrics(),samples=[],errors={},started=performance.now(),endAt=started+seconds*1000;
  let peak={...before},sampling=false;
  let nextArrival=0;
  const timer=setInterval(async()=>{
    if(sampling) return;sampling=true;
    try {const current=await metrics();for(const key of Object.keys(current)) if(current[key].rssBytes>peak[key].rssBytes) peak[key]=current[key];}
    catch { /* Los errores de carga se contabilizan en las operaciones. */ }
    finally {sampling=false;}
  },1000);
  try {
    await Promise.all(Array.from({length:concurrency},async()=>{
      while(performance.now()<endAt) {
        if(mode==='arrival') {
          const scheduled=started+nextArrival++*1000/targetRps;
          if(scheduled>=endAt) break;
          const delay=scheduled-performance.now();
          if(delay>0) await new Promise(resolve=>setTimeout(resolve,delay));
        }
        const start=performance.now();
        try {await action();samples.push(performance.now()-start);}
        catch(error) {const key=String(error.code || error.status || 'REQUEST_FAILED');errors[key]=(errors[key] || 0)+1;}
      }
    }));
  } finally {clearInterval(timer);while(sampling) await new Promise(resolve=>setTimeout(resolve,10));}
  const elapsedMs=performance.now()-started,after=await metrics(),failures=Object.values(errors).reduce((a,b)=>a+b,0);
  samples.sort((a,b)=>a-b);
  const p95=samples.length?samples[Math.min(samples.length-1,Math.ceil(samples.length*.95)-1)]:null;
  const resources=Object.fromEntries(Object.keys(before).map(key=>[key,{cpuCorePercent:Number(((after[key].cpuUserMicros+after[key].cpuSystemMicros-before[key].cpuUserMicros-before[key].cpuSystemMicros)/(elapsedMs*10)).toFixed(2)),peakRssMiB:Number((Math.max(peak[key].rssBytes,after[key].rssBytes)/1048576).toFixed(2))}]));
  const throughputRps=(samples.length+failures)*1000/elapsedMs,plannedRequests=mode==='arrival'?Math.ceil(seconds*targetRps):null;
  const targetRpsMet=mode==='arrival'?samples.length*1000/elapsedMs>=targetRps*.95:null;
  const result={name,targetRps:mode==='arrival'?targetRps:null,plannedRequests,targetRpsMet,elapsedSeconds:elapsedMs/1000,successes:samples.length,failures,throughputRps,p95Ms:p95,objectiveP95Ms:objectiveMs,objectiveMet:objectiveMs===null?null:p95!==null && p95<objectiveMs && failures===0 && targetRpsMet!==false,errorRate:failures/(samples.length+failures),errors,resources};
  report.scenarios.push(result);console.log(JSON.stringify({scenario:name,successes:result.successes,failures,p95Ms:p95,rps:result.throughputRps,objectiveMet:result.objectiveMet}));
}
try {
  connection=await connectDatabase(database);const {db,client}=connection;await seed(db);
  const today=DateTime.now().setZone('America/Santiago').toISODate(),productId=stableId('html:3').toHexString(),branchId=stableId('branch:recoleta');
  for(let offset=0;offset<(profile==='capacity'?saleCount:0);offset+=25) await transaction(connection,async session=>{
    for(let index=offset;index<Math.min(saleCount,offset+25);index++) {
      const orderId=new ObjectId().toHexString(),saleId=new ObjectId().toHexString();
      await projectEvent(db,{type:'payments.approved',data:{orderId,saleId,sale:{orderId,saleId,total:6500,confirmedAt:DateTime.fromISO(today,{zone:'America/Santiago'}).plus({hours:12,seconds:index}).toJSDate(),cancelled:false,items:[{productId,name:'Carga sintética',quantity:1,unitPrice:6500}]}}},session);
    }
  });
  const password=randomUUID()+'-Aa1';
  await db.collection('users').insertOne({name:'Dueño de prueba de carga',email:'load-owner@example.test',passwordHash:await hashPassword(password),role:'owner',active:true,emailVerified:true,activationStatus:'ready'});
  const clientId=new ObjectId();
  await db.collection('users').insertOne({_id:clientId,name:'Cliente de carga',email:'load-client@example.test',passwordHash:await hashPassword(password),role:'client',active:true,emailVerified:true,activationStatus:'ready'});
  await db.collection('clients').insertOne({_id:clientId,run:`load-${clientId}`,phone:'+56912345678',address:{street:'Calle sintética 123',commune:'Recoleta',province:'Santiago',region:'Metropolitana'}});
  cluster=await startCluster({processFile:path.join(root,'soporte/pruebas/fixtures/system-process.js'),env:{PORT:String(port),SYSTEM_PORT_BASE:String(base),APP_ORIGIN:origin,MONGODB_DATABASE:database,TEST_RATE_LIMITS:String(profile==='policies'),INTEGRATION_DELIVERY_ENABLED:'false',PAYMENT_PROVIDER:'disabled',EMAIL_PROVIDER:'disabled'}});
  let response=await fetch(origin+'/api/v1/session'),cookie=response.headers.getSetCookie()[0].split(';')[0],session=(await response.json()).data;
  response=await fetch(origin+'/api/v1/session',{method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-CSRF-Token':session.csrfToken},body:JSON.stringify({email:profile==='checkout'?'load-client@example.test':'load-owner@example.test',password})});
  if(!response.ok) throw new Error('LOAD_LOGIN_FAILED');cookie=response.headers.getSetCookie()[0].split(';')[0];session=(await response.json()).data;
  const input={items:[{productId:new ObjectId(productId),quantity:1}],branchId},restInput={items:[{product_id:productId,quantity:1}],branch_id:branchId.toHexString()};
  report.configuration.restStockRequestEnvelopeBytes=Buffer.byteLength(JSON.stringify({payload:pack(restInput)}));
  report.configuration.restStockFormat='Contrato interno actual: BSON codificado en envoltura JSON; mismo cálculo que gRPC.';
  if(profile==='policies') {
    let accepted=0,limited=0;const unexpected=[];
    for(let index=0;index<125;index++) {
      const response=await fetch(origin+'/api/v1/products?limit=100'),body=await response.json();
      if(response.status===200) accepted++;
      else if(response.status===429 && body.error?.code==='RATE_LIMITED' && Number(response.headers.get('retry-after'))>0) limited++;
      else unexpected.push(response.status);
    }
    report.policyCheck={accepted,limited,unexpected,passed:accepted===120 && limited===5 && !unexpected.length};
    if(!report.policyCheck.passed) throw new Error('GATEWAY_RATE_LIMIT_MISMATCH');
    console.log(JSON.stringify({scenario:'gateway-policy',...report.policyCheck}));
  } else if(profile==='checkout') {
    await measure('checkout-S06-S07',async()=>{
      const headers={Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-CSRF-Token':session.csrfToken};
      const quote=await fetch(origin+'/api/v1/order-quotes',{method:'POST',headers,body:JSON.stringify({items:[{productId,quantity:1}],deliveryMethod:'pickup',branchId:branchId.toHexString()})}),quoted=await quote.json();
      if(!quote.ok) throw {code:quoted.error?.code || quote.status};
      const order=await fetch(origin+'/api/v1/orders',{method:'POST',headers:{...headers,'Idempotency-Key':randomUUID()},body:JSON.stringify({quoteId:quoted.data.quoteId})}),ordered=await order.json();
      if(!order.ok || !ordered.data?.order?.id) throw {code:ordered.error?.code || order.status};
    },null,10);
    report.checkoutNote='Cada muestra recorre cotización y creación real de pedido con reserva; no inicia pagos. Los 25 ms del MD corresponden a llamadas internas, no se presentan como objetivo de todo el recorrido.';
  } else {
  await measure('catalog-public',async()=>{const result=await fetch(origin+'/api/v1/products?limit=100');if(!result.ok) throw {status:result.status};await result.arrayBuffer();},80,80);
  await measure('stock-rest-private',async()=>{const result=await transport.rpc('inventory','/internal/stock-check',restInput);if(!result.all_available) throw {code:'UNEXPECTED_STOCK'};},25,25);
  await measure('stock-grpc-private',async()=>{const result=await grpc.checkStock(input);if(!result.all_available) throw {code:'UNEXPECTED_STOCK'};},25,25);
  await measure('sales-report-private-projection',async()=>{const result=await fetch(origin+`/api/v1/sales-reports?from=${today}&to=${today}`,{headers:{Cookie:cookie}});if(!result.ok) throw {status:result.status};const body=await result.json();if(body.data.summary.validSalesCount!==saleCount) throw {code:'REPORT_MISMATCH'};},80,10);
  }
} catch(error) {report.failure=String(error.code || error.message || 'LOAD_FAILED');process.exitCode=1;console.error('La carga no pudo completarse; revisa la evidencia local.');}
finally {
  grpc.close();closePrivateConnections();await cluster?.stop();
  if(connection) {if(/^sandwichdv_systems_test_[a-f\d]{32}$/.test(connection.db.databaseName)) await connection.db.dropDatabase();await connection.client.close();}
  await fs.mkdir(path.join(root,'.local'),{recursive:true});
  const file=path.join(root,'.local','load-test-latest.json');await fs.writeFile(file,JSON.stringify(report,null,2));await fs.writeFile(path.join(root,'.local',`load-test-${profile}-${mode}.json`),JSON.stringify(report,null,2));console.log('Evidencia: .local/load-test-latest.json');
}
