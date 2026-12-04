// Define el puerto, los servicios y las colecciones que corresponden a cada sistema.
export const systems = {
  clients: { port: 3101, services: ['S02','S03','S04','S05','S12','S15','S16','S17','A01','A02','A03','A04','A05','A06','A07','A08','A09','A10','A11','A12','A13','A14','A15'], collections: ['users','clients','sessions','recoveryRequests','emailValidations','guards','savedPaymentMethods','cardEnrollments','accountChallenges','emailVerificationRequests','geocodingCache','geocodingUsage','addressValidations'] },
  inventory: { port: 3102, services: ['S01','S10','S11','S21','S22','C01','C07'], collections: ['products','images','promotions','branches','counters','stockReservations','inventoryLevels'] },
  orders: { port: 3103, services: ['S06','S07','S18','C02','C04','C09','C10','C11'], collections: ['quotes','orders'] },
  payments: { port: 3104, services: ['S08','S13','C03','C06'], collections: ['payments','paymentEvents','sales','cashRegisters'] },
  dispatch: { port: 3105, services: ['S19','S20'], collections: ['dispatchQueue','dispatchEvents','dispatchCounters'] },
  billing: { port: 3106, services: ['S14'], collections: ['receipts'] },
  reporting: { port: 3109, services: ['S09'], collections: ['daily_sales_summary','reportingSales','reportingReceipts','reportingState'] }
};
export const serviceOwner = id => id==='C08'?'graphql':Object.keys(systems).find(name => systems[name].services.includes(id));
export const privateSystemNames = [...Object.keys(systems).filter(name=>name!=='reporting'),'storage','graphql','reporting'];
export const systemUrls = base => Object.fromEntries(privateSystemNames.map((name,index)=>[name,`https://127.0.0.1:${base+index+1}`]));
export function collectionOwner(collection, requester) {
  if (['idempotency','jobs','integrationOutbox','integrationInbox','auditEvents'].includes(collection)) return requester;
  return Object.keys(systems).find(name => systems[name].collections.includes(collection));
}
export function physicalCollection(collection, owner) {
  return ['integrationOutbox','integrationInbox','auditEvents'].includes(collection) ? `${owner}_${collection}` : collection;
}
export const dependencies = {
  clients: {},
  inventory: { clients: ['users','sessions'], orders: ['orders'] },
  orders: { clients: ['users','sessions','clients'], inventory: ['products','promotions','branches','stockReservations','inventoryLevels'] },
  payments: { clients: ['users','sessions'], orders: ['orders'], billing: ['receipts'] },
  dispatch: { clients: ['users','sessions'], orders: ['orders'] },
  billing: { clients: ['users','sessions'], orders: ['orders'], payments: ['sales'] },
  reporting: { clients: ['users','sessions'] }
};
export const eventTargets = { 'orders.created': ['inventory'], 'orders.cancelled': ['inventory','dispatch','reporting'], 'orders.delivered': ['dispatch'], 'payments.approved': ['inventory','dispatch','billing','reporting'], 'receipts.issued': ['reporting'] };
