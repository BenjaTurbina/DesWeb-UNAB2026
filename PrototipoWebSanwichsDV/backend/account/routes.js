import { updateProfile, logout } from './profile.js';
import { listCards, startEnrollment, removeCard } from './cards.js';

// Ampliación de Mi cuenta; conserva sin renumerar los contratos originales S01–S20.
export const accountRoutes = [
  ['A01', 'put', '/me/profile', updateProfile, ['client', 'administrator', 'owner', 'cashier', 'dispatch']],
  ['A02', 'get', '/me/payment-methods', listCards, ['client']],
  ['A03', 'post', '/me/payment-method-enrollments', startEnrollment, ['client']],
  ['A04', 'delete', '/me/payment-methods/:cardId', removeCard, ['client']],
  ['A05', 'delete', '/session', logout, 'anonymous']
];
