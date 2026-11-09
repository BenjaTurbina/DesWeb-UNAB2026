import { deliveryCoordinates, parse } from '../lib/validation.js';
import { ensure } from '../lib/errors.js';
import { geoapifySelected } from '../geocoding/geoapify.js';
import { verifiedLocation } from '../geocoding/service.js';

// Calcula la distancia en línea recta entre dos puntos usando su latitud y longitud.
export function distanceKm(a,b) {
  const rad=value=>value*Math.PI/180;
  const lat=rad(a.latitude-b.latitude),lon=rad(a.longitude-b.longitude);
  const haversine=Math.sin(lat/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(lon/2)**2;
  const bounded=Math.max(0,Math.min(1,haversine));
  return 6371*2*Math.atan2(Math.sqrt(bounded),Math.sqrt(1-bounded));
}
export async function deliveryLocation(ctx,address,session) {
  if(address.validationId || geoapifySelected()) {
    if(ctx.dependencies?.validatedLocation) return ctx.dependencies.validatedLocation({address,userId:ctx.user._id,...(session?.ticket?{ticket:session.ticket}:{})});
    return verifiedLocation(ctx.db,address,ctx.user._id,session);
  }
  if(address.coordinates) return {...parse(deliveryCoordinates,address.coordinates),basis:'customer_coordinates'};
  // Si la dirección todavía no tiene un punto, se consulta el proveedor configurado.
  const location=await ctx.adapters.geocode(address);
  ensure(location && Number.isFinite(location.latitude) && Math.abs(location.latitude)<=90 && Number.isFinite(location.longitude) && Math.abs(location.longitude)<=180,502,'LOCATION_INVALID','No se pudo determinar un punto de entrega válido.');
  const normalize=value=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
  ensure(['commune','province','region'].every(key=>normalize(location[key])===normalize(address[key])),422,'VALIDATION_ERROR','La comuna, provincia y región no corresponden a la dirección.');
  return {...location,basis:'geocoded'};
}
export function branchDistance(location,branch) {
  const valid=value=>Number.isFinite(value.latitude) && Math.abs(value.latitude)<=90 && Number.isFinite(value.longitude) && Math.abs(value.longitude)<=180;
  ensure(valid(branch),503,'BRANCH_LOCATION_UNAVAILABLE','La sucursal no tiene coordenadas válidas. Selecciona otra o consulta al local.');
  const radius=branch.deliveryRadiusKm ?? 3;
  ensure(Number.isFinite(radius) && radius>0,503,'BRANCH_LOCATION_UNAVAILABLE','La cobertura de la sucursal requiere configuración.');
  return {branch,km:distanceKm(location,branch),radiusKm:Math.min(3,radius)};
}
