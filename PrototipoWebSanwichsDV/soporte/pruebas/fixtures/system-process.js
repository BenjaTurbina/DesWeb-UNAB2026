import { runSystem } from '../../../backend/systems/process.js';
if (!/^sandwichdv_systems_test_[a-f0-9]{32}$/.test(process.env.MONGODB_DATABASE || '')) throw new Error('Los proveedores dobles requieren una base temporal de prueba.');
// Las pruebas nunca envían correos aunque el desarrollador ya haya configurado Gmail.
process.env.ACCOUNT_EMAIL_DELIVERY_ENABLED='false';
process.env.INTEGRATION_DELIVERY_ENABLED='false';
process.env.EMAIL_PROVIDER='disabled';
process.env.RECEIPT_PROVIDER=process.env.TEST_RECEIPT_LOCAL==='true'?'local_test':'disabled';
process.env.RECEIPT_EMAIL_DELIVERY_ENABLED='false';
process.env.GEOCODING_PROVIDER='coordinates';
if(process.env.SANDWICH_SYSTEM_NAME==='clients') process.env.GEOAPIFY_API_KEY='a'.repeat(32);else delete process.env.GEOAPIFY_API_KEY;
delete process.env.SMTP_USER;delete process.env.SMTP_APP_PASSWORD;delete process.env.RESEND_API_KEY;
await runSystem({ rateLimits:process.env.TEST_RATE_LIMITS==='true',adapters: {
  paymentConfigured: () => true,
  searchAddress: async () => [{latitude:-33.42761,longitude:-70.6467278,label:'Av. Recoleta 450, Recoleta, Chile',confidence:1}],
  validateEmail: async email => { if (email.startsWith('outage@')) throw Object.assign(new Error('Proveedor no disponible.'), { status: 503 }); return { result: 'unknown', exists: null, active: null }; },
  geocode: async address => ({ ...address, latitude: -33.42761, longitude: -70.6467278, verified: true }),
  startPayment: async payment => ({ provider: 'test', reference: payment._id.toHexString(), redirectUrl: 'https://example.test/pay' }),
  verifyPayment: async payment => ({ reference: payment.providerReference, status: payment.retryFixture?'pending':'approved',...(payment.retryFixture?{providerStatus:'INITIALIZED'}:{}),amount: payment.amount, currency: 'CLP' }),
  issueReceipt: async () => { throw new Error('No se emiten documentos de prueba como boletas reales.'); }
} });
