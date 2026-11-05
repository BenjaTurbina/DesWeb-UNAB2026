// Límites de negocio. Conserva los nombres y las veinte operaciones originales.
export const systems = {
  clients: { port: 3101, services: ['S02','S03','S04','S05','S12','S15','S16','S17','A01','A02','A03','A04','A05'], collections: ['users','clients','sessions','recoveryRequests','emailValidations','guards','savedPaymentMethods','cardEnrollments','accountChallenges'] },
  inventory: { port: 3102, services: ['S01','S10','S11','C01'], collections: ['products','images','promotions','branches','counters','stockReservations','inventoryLevels'] },
  orders: { port: 3103, services: ['S06','S07','S18','C02'], collections: ['quotes','orders'] },
  payments: { port: 3104, services: ['S08','S09','S13'], collections: ['payments','paymentEvents','sales','cashRegisters'] },
  dispatch: { port: 3105, services: ['S19','S20'], collections: ['dispatchQueue'] },
  billing: { port: 3106, services: ['S14'], collections: ['receipts'] }
};
export const serviceOwner = id => Object.keys(systems).find(name => systems[name].services.includes(id));
export function collectionOwner(collection, requester) {
  if (['idempotency','jobs','integrationOutbox','integrationInbox'].includes(collection)) return requester;
  return Object.keys(systems).find(name => systems[name].collections.includes(collection));
}
export function physicalCollection(collection, owner) {
  return ['integrationOutbox','integrationInbox'].includes(collection) ? `${owner}_${collection}` : collection;
}
export const dependencies = {
  clients: {},
  inventory: { clients: ['users','sessions'], orders: ['orders'] },
  orders: { clients: ['users','sessions','clients'], inventory: ['products','promotions','branches','stockReservations','inventoryLevels'] },
  payments: { clients: ['users','sessions'], orders: ['orders'], billing: ['receipts'] },
  dispatch: { clients: ['users','sessions'], orders: ['orders'] },
  billing: { clients: ['users','sessions'], orders: ['orders'], payments: ['sales'] }
};
export const eventTargets = { 'orders.created': ['inventory'], 'orders.cancelled': ['inventory','dispatch'], 'payments.approved': ['inventory','dispatch','billing'] };
