// Comprueba las conexiones seguras de los servicios internos.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createPrivateHttpsServer, privateFetch, closePrivateConnections } from '../../backend/integration/private-http.js';

let server, address;
before(async () => {
  const app=express();
  app.use(express.json());
  app.all('/echo',(req,res)=>res.json({method:req.method,body:req.body,length:req.get('Content-Length'),chunked:Boolean(req.get('Transfer-Encoding'))}));
  server=await createPrivateHttpsServer('clients',app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  address=`https://127.0.0.1:${server.address().port}/echo`;
});
after(async()=>{closePrivateConnections();if(server) await new Promise(resolve=>server.close(resolve));});

test('HTTP privado: DELETE transporta JSON completo con longitud UTF-8 explícita',async()=>{
  const body=JSON.stringify({name:'Sesión de prueba Ñ'});
  const response=await privateFetch('entry','clients',address,{method:'DELETE',headers:{'Content-Type':'application/json'},body});
  assert.equal(response.status,200);
  assert.ok(response.headers.get('Content-Type')?.includes('application/json'));
  const result=await response.json();
  assert.deepEqual(result.body,JSON.parse(body));assert.equal(Number(result.length),Buffer.byteLength(body));assert.equal(result.chunked,false);
});

test('HTTP privado: DELETE con objeto vacío no interfiere con la siguiente petición',async()=>{
  for(const method of ['DELETE','POST','PUT','DELETE']) {
    const response=await privateFetch('entry','clients',address,{method,headers:{'Content-Type':'application/json'},body:'{}'});
    assert.equal(response.status,200,method);
    const result=await response.json();assert.deepEqual(result.body,{});assert.equal(result.length,'2');
  }
});

test('HTTP privado: recalcula longitud y elimina encabezados de cuerpo contradictorios',async()=>{
  const body=Buffer.from(JSON.stringify({message:'Datos con acentos: áéíóú'}));
  const response=await privateFetch('entry','clients',address,{method:'DELETE',headers:{'Content-Type':'application/json','content-length':'1','Transfer-Encoding':'chunked'},body});
  assert.equal(response.status,200);const result=await response.json();assert.equal(Number(result.length),body.length);assert.equal(result.chunked,false);assert.deepEqual(result.body,JSON.parse(body));
});
