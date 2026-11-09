import { updateProfile, logout } from './profile.js';
import { listCards, startEnrollment, removeCard } from './cards.js';
import { withPolicies } from '../access/policies.js';
import { requestVerification, confirmVerification, resendVerification, verificationStatus } from './email-verification.js';
import { validateAddress } from '../geocoding/service.js';
import { listClients, getClient, createClient, updateClient, resendClientActivation } from './clients.js';

// Agrupa las rutas de perfil, tarjetas, verificación de correo y gestión de clientes.
export const accountRoutes = withPolicies([
  ['A01', 'put', '/me/profile', updateProfile],
  ['A02', 'get', '/me/payment-methods', listCards],
  ['A03', 'post', '/me/payment-method-enrollments', startEnrollment],
  ['A04', 'delete', '/me/payment-methods/:cardId', removeCard],
  ['A05', 'delete', '/session', logout],
  ['A06', 'post', '/email-verification-requests', requestVerification],
  ['A07', 'post', '/email-verification-requests/:requestId/confirmation', confirmVerification],
  ['A08', 'post', '/email-verification-requests/:requestId/resend', resendVerification],
  ['A09', 'get', '/email-verification-requests/:requestId', verificationStatus],
  ['A10','post','/address-validations',validateAddress],
  ['A11','get','/admin/clients',listClients],
  ['A12','get','/admin/clients/:clientId',getClient],
  ['A13','post','/admin/clients',createClient],
  ['A14','put','/admin/clients/:clientId',updateClient],
  ['A15','post','/admin/clients/:clientId/activation',resendClientActivation]
]);
