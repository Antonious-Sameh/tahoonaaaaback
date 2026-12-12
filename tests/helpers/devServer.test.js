// NOT part of the normal suite (skipped unless DEV_SERVER=1). Boots the REAL
// Express app on :4000 over the in-memory DB (tests/helpers/fakeDb.js) with a
// seeded customer, so the UI can be exercised in a real browser without MongoDB.
import { it, vi } from 'vitest';
vi.mock('../../src/models/Customer.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/Sale.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/CustomerPayment.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/SalesReturn.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/CustomerCreditPayout.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/CustomerDebtTransfer.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/CustomerLoan.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/CashboxTransaction.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/Expense.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/Purchase.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/PurchaseReturn.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/Supplier.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/SupplierPayment.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/SupplierCreditReceipt.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/models/Product.js', async (o) => { const { makeModel } = await import('./fakeDb.js'); return { default: makeModel((await o()).default) }; });
vi.mock('../../src/services/sequence.service.js', () => {
  const c = {};
  return { nextSequence: async (key, prefix) => `${prefix}-${String((c[key] = (c[key] || 0) + 1)).padStart(5, '0')}`, default: {} };
});
vi.mock('../../src/utils/transactions.js', async () => { const { withTransaction } = await import('./fakeDb.js'); return { withTransaction, default: withTransaction }; });
vi.mock('../../src/services/activityLog.service.js', () => ({ recordActivity: async () => {}, listActivity: async () => ({ items: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } }) }));
vi.mock('../../src/services/auditLog.service.js', () => ({ recordAuditLog: async () => {}, listAuditLogs: async () => ({ items: [], pagination: {} }) }));
vi.mock('../../src/services/auth.service.js', async () => {
  const { signAccessToken } = await import('../../src/config/jwt.js');
  return { refresh: async () => ({ accessToken: signAccessToken({ deviceId: 'dev' }), refreshToken: 'rt' }) };
});

it.runIf(process.env.DEV_SERVER === '1')('serve', async () => {
  const { seed } = await import('./fakeDb.js');
  const { default: Customer } = await import('../../src/models/Customer.js');
  const { default: Sale } = await import('../../src/models/Sale.js');
  const { default: Cash } = await import('../../src/models/CashboxTransaction.js');
  const c = seed(Customer, { name: 'عميل تجريبي', phone: '0100', address: 'القاهرة' });
  seed(Sale, { customerId: c._id, invoiceNumber: 1, total: 1000, paid: 0, date: new Date(), items: [] });
  seed(Cash, { type: 'in', amount: 5000, reason: 'رصيد افتتاحي', refType: 'manual', date: new Date() });
  const { default: Product } = await import('../../src/models/Product.js');
  seed(Product, { name: 'قماش', code: 'F1', salePrice: 1000, purchasePrice: 600, quantity: 20, minQuantity: 2, isActive: true });
  seed(Product, { name: 'خيط', code: 'T1', salePrice: 10.33, purchasePrice: 7, quantity: 5, minQuantity: 1, isActive: true });
  // eslint-disable-next-line no-console
  console.log('CUSTOMER_ID=' + c._id);
  const { createApp } = await import('../../src/app.js');
  // eslint-disable-next-line no-console
  createApp().listen(4000, () => console.log('LISTENING 4000'));
  await new Promise(() => {});
}, 2_000_000_000);
