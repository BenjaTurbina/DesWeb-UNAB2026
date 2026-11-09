export const sessionLifetimeMs=2*3600000;
// Define cuánto duran las sesiones y qué datos personales necesitan protección.
export const retentionPolicy={addressAfterClosureDays:365,auditMinimumYears:6,quotesMinutes:10};
export const sensitiveFields=Object.freeze({
  users:['name','email'],clients:['run','birthDate','sex','phone','address'],
  orders:['contact','delivery.address','delivery.coordinates','cancellation.reason'],
  quotes:['delivery.address','delivery.coordinates','input.deliveryAddress'],
  accountChallenges:['email'],recoveryRequests:['email'],sessions:['csrfToken'],idempotency:['response'],geocodingCache:['candidates'],addressValidations:['location']
});
export const indexedSensitiveFields={users:['email'],clients:['run'],accountChallenges:['email'],recoveryRequests:['email']};
export const dataInventory=Object.freeze({
  catalog:{classification:'public',owner:'inventory',purpose:'Presentar menú, precios e imágenes.'},
  name:{classification:'personal',owner:'clients',purpose:'Identificar la cuenta y rotular su pedido.',roles:['self','administrator','dispatch']},
  run:{classification:'personal',owner:'clients',purpose:'Identificación única del cliente.',roles:['self','administrator'],representation:'masked'},
  birthDate:{classification:'personal',owner:'clients',purpose:'Datos de identificación de la cuenta.',roles:['self','administrator']},
  sex:{classification:'personal',owner:'clients',purpose:'Dato opcional de identificación declarado por el titular.',roles:['self','administrator']},
  email:{classification:'personal',owner:'clients',purpose:'Inicio de sesión y comunicaciones solicitadas.',roles:['self','administrator']},
  phone:{classification:'personal',owner:'clients',purpose:'Coordinar la entrega del pedido.',roles:['self','dispatch']},
  address:{classification:'sensitive',owner:'orders',purpose:'Validar cobertura y realizar la entrega.',retentionDays:365},
  cancellationReason:{classification:'sensitive',owner:'orders',purpose:'Trazabilidad administrativa.',roles:['administrator','owner'],minimumRetentionYears:6},
  password:{classification:'credential',owner:'clients',purpose:'Autenticar cuentas.',representation:'argon2id'},
  session:{classification:'credential',owner:'clients',purpose:'Mantener una sesión revocable.',lifetimeMs:sessionLifetimeMs},
  providerTokens:{classification:'credential',owner:'clients/payments',purpose:'Continuar pagos e inscripciones tokenizadas.',representation:'encrypted'},
  cardData:{classification:'third-party-critical',owner:'external-provider',purpose:'Procesamiento bancario externo.',retentionDays:0}
});
export const maskRun=value=>typeof value==='string'?value.replace(/[.\s-]/g,'').slice(0,5)+'.xxx-x':null;
