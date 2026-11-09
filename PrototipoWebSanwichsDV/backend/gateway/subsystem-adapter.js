import { randomUUID } from 'node:crypto';
import { ApiError } from '../lib/errors.js';
import { SecretProvider } from './secret-provider.js';

// Consulta un servicio interno usando su dirección configurada y un tiempo de espera.
export class SubsystemAdapter {
  constructor(target,transport) { this.target=target; this.transport=transport; }
  async get(pathname,context) {
    const cookie=context.req.get('Cookie') || '', requestId=context.req.requestId || randomUUID();
    const headers={Accept:'application/json',...(cookie ? {Cookie:cookie} : {}),...(await SecretProvider.local()).contextHeaders({target:this.target,method:'GET',pathname,cookie,user:context.user,requestId})};
    const response=await this.transport.request(this.target,pathname,{method:'GET',headers,raw:true,timeoutMs:context.deadlineMs || 1800,signal:context.signal});
    const body=await response.json();
    if (!response.ok) throw new ApiError(response.status,body.error?.code || 'SUBSYSTEM_UNAVAILABLE',body.error?.message || 'No se pudo completar la consulta.');
    return body;
  }
}
