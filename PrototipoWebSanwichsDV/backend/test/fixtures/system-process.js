import { runSystem } from '../../systems/process.js';
if (!/^sandwichdv_systems_test_[a-f0-9]{32}$/.test(process.env.MONGODB_DATABASE || '')) throw new Error('Los proveedores dobles requieren una base temporal de prueba.');
await runSystem({ adapters: {
  paymentConfigured: () => true,
  validateEmail: async email => { if (email.startsWith('outage@')) throw Object.assign(new Error('Proveedor no disponible.'), { status: 503 }); return { result: 'unknown', exists: null, active: null }; },
  geocode: async address => ({ ...address, latitude: -33.42761, longitude: -70.6467278, verified: true }),
  startPayment: async payment => ({ provider: 'test', reference: payment._id.toHexString(), redirectUrl: 'https://example.test/pay' }),
  verifyPayment: async payment => ({ reference: payment.providerReference, status: 'approved', amount: payment.amount, currency: 'CLP' }),
  issueReceipt: async () => { throw new Error('No se emiten documentos de prueba como boletas reales.'); }
} });
