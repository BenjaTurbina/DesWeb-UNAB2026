// Revisa la configuración local de direcciones sin hacer consultas al proveedor.
import { geoapifyConfigured,geoapifySelected } from '../backend/geocoding/geoapify.js';
const limit=Number(process.env.GEOAPIFY_DAILY_LIMIT || 200);
const prepared=geoapifySelected() && geoapifyConfigured() && /^[a-f\d]{64}$/i.test(process.env.INTEGRATION_ENCRYPTION_KEY || '') && Number.isInteger(limit) && limit>0 && limit<=3000;
console.log(prepared?'Configuración local preparada para Geoapify.':'Falta configurar Geoapify. Ejecuta npm run geocoding:configure.');
console.log(`Límite propio por día UTC: ${Number.isInteger(limit) && limit>0 && limit<=3000?limit:'inválido'}.`);
console.log('Esta revisión no consulta la API ni comprueba la validez de la clave con el proveedor. La primera búsqueda se realiza al pulsar Validar dirección en la página.');
if(!prepared) process.exitCode=1;
