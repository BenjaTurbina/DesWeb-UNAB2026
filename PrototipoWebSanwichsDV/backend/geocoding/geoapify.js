// Consulta Geoapify y conserva los resultados que coinciden con la dirección ingresada.
import { z } from 'zod';
import { ensure, ApiError } from '../lib/errors.js';

export const normalize=value=>String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\b(region|provincia|comuna|de|del|chile)\b/g,' ').replace(/[^a-z\d]+/g,' ').trim().replace(/\s+/g,' ');
const region=value=>normalize(value).includes('metropolitana')?'metropolitana':normalize(value);
export const geoapifySelected=()=>process.env.GEOCODING_PROVIDER==='geoapify';
export const geoapifyConfigured=()=>/^[a-z\d_-]{16,128}$/i.test(process.env.GEOAPIFY_API_KEY || '');
export function addressParts(value) {return {street:value.street.trim(),commune:value.commune.trim(),province:value.province.trim(),region:value.region.trim()};}
export function addressKey(value) {return JSON.stringify(Object.values(addressParts(value)).map(normalize));}
const payload=z.object({results:z.array(z.object({lat:z.number().finite().min(-90).max(90),lon:z.number().finite().min(-180).max(180),formatted:z.string().max(600),country_code:z.string(),street:z.string().optional(),housenumber:z.string().optional(),city:z.string().optional(),suburb:z.string().optional(),district:z.string().optional(),city_district:z.string().optional(),municipality:z.string().optional(),county:z.string().optional(),state:z.string().optional(),result_type:z.string(),rank:z.object({confidence:z.number().min(0).max(1),confidence_building_level:z.number().optional(),match_type:z.string().optional()})})).max(5)});

export async function searchGeoapify(address,{fetcher=fetch}={}) {
  ensure(geoapifyConfigured(),503,'GEOCODING_NOT_CONFIGURED','Falta configurar la clave de Geoapify en el servidor.');
  const parts=addressParts(address),url=new URL('https://api.geoapify.com/v1/geocode/search');
  url.search=new URLSearchParams({text:`${parts.street}, ${parts.commune}, ${parts.province}, ${parts.region}, Chile`,filter:'countrycode:cl',lang:'es',format:'json',limit:'5',apiKey:process.env.GEOAPIFY_API_KEY}).toString();
  let response;
  try {response=await fetcher(url,{signal:AbortSignal.timeout(4500),redirect:'error',headers:{Accept:'application/json'}});}
  catch {throw new ApiError(503,'GEOCODING_UNAVAILABLE','No se pudo consultar la dirección. Inténtalo más tarde.');}
  ensure(![401,403].includes(response.status),503,'GEOCODING_AUTHENTICATION_FAILED','Geoapify rechazó la configuración del servidor.');
  ensure(response.status!==429,429,'GEOCODING_PROVIDER_LIMIT','El proveedor alcanzó su límite de consultas. Inténtalo más tarde.');
  ensure(response.ok,503,'GEOCODING_UNAVAILABLE','El proveedor de direcciones no está disponible.');
  const reader=response.body?.getReader();ensure(reader,502,'GEOCODING_INVALID_RESPONSE','La respuesta de direcciones no es válida.');
  const chunks=[];let size=0;
  try {for(;;) {const {done,value}=await reader.read();if(done) break;size+=value.byteLength;if(size>1000000) {await reader.cancel();throw new ApiError(502,'GEOCODING_INVALID_RESPONSE','La respuesta de direcciones excede el tamaño permitido.');}chunks.push(Buffer.from(value));}} catch(error) {if(error instanceof ApiError) throw error;throw new ApiError(503,'GEOCODING_UNAVAILABLE','La consulta de dirección no pudo completarse. Inténtalo más tarde.');} finally {reader.releaseLock();}
  let parsed;try {parsed=payload.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch {throw new ApiError(502,'GEOCODING_INVALID_RESPONSE','La respuesta de direcciones no es válida.');}
  const requestedNumber=parts.street.match(/\d+[a-z]?/gi)?.at(-1)?.toLowerCase();
  // Compara calle, número y comuna para descartar ubicaciones poco precisas.
  const candidates=parsed.results.filter(item=>{
    const towns=[item.city,item.suburb,item.district,item.city_district,item.municipality].filter(Boolean).map(normalize);
    return item.country_code.toLowerCase()==='cl' && ['building','amenity'].includes(item.result_type) && item.rank.confidence>=.9 && item.rank.confidence_building_level!==0 && !['match_by_street','match_by_postcode','match_by_city_or_disrict','match_by_country_or_state'].includes(item.rank.match_type)
      && item.street && item.housenumber && requestedNumber===item.housenumber.toLowerCase() && towns.includes(normalize(parts.commune)) && normalize(item.county)===normalize(parts.province) && region(item.state)===region(parts.region);
  }).map(item=>({latitude:item.lat,longitude:item.lon,label:item.formatted,confidence:item.rank.confidence}));
  ensure(candidates.length,422,'ADDRESS_NOT_FOUND','No encontramos la calle y número con suficiente precisión en esa comuna. Revisa la dirección e inténtalo nuevamente.');
  return [...new Map(candidates.map(item=>[`${item.latitude}:${item.longitude}`,item])).values()];
}
