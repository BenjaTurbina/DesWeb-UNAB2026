// Permite consultar, renovar o revocar las credenciales que usan los servicios internos.
import { serviceActors,serviceCredentials,maintainIdentities,rotateIdentity,revokeServiceToken } from '../backend/integration/credentials.js';
import { maintainGatewaySecrets,rotateGatewaySecret } from '../backend/gateway/hmac-secrets.js';
import { secretCatalog } from '../backend/integration/secret-catalog.js';

const [operation,reference,...flags]=process.argv.slice(2);
if(operation==='status') {
  await maintainIdentities();await maintainGatewaySecrets();
  const registry=(await serviceCredentials('entry')).registry();
  console.log(JSON.stringify({references:Object.keys(secretCatalog),identities:serviceActors.map(actor=>{const identity=registry.actors[actor],key=identity.keys[identity.current];return {actor,expiresAt:new Date(key.expiresAt).toISOString(),revoked:Boolean(key.revokedAt)};})},null,2));
} else if(operation==='rotate' && serviceActors.includes(reference)) {await rotateIdentity(reference,{revoke:flags.includes('--revoke')});console.log('Credencial técnica renovada.');}
else if(operation==='revoke-token' && reference) {await revokeServiceToken(reference);console.log('Token técnico revocado.');}
else if(['rotate-session','rotate-csrf'].includes(operation)) {await maintainGatewaySecrets();await rotateGatewaySecret(operation==='rotate-session'?'session':'csrf',{revoke:reference==='--revoke'});console.log('Secreto del gateway renovado.');}
else throw new Error('Uso: npm run integration:secrets -- status | rotate ACTOR [--revoke] | revoke-token JTI | rotate-session [--revoke] | rotate-csrf [--revoke]');
