/**
 * OPT-IN, NEVER RUNS BY DEFAULT. Exercises the REAL services against a REAL
 * MongoDB replica set (transactions required) to check what the in-memory
 * tests in tests/integration cannot: genuine concurrency.
 *
 *   LIVE_MONGO_URI="mongodb://localhost:27017/?replicaSet=rs0" npx vitest run tests/live
 *
 * Safety: it ONLY ever touches a throw-away database named
 * `loan_concurrency_test_<random>` (the `dbName` option overrides whatever
 * database the URI names) and drops exactly that database at the end. Point
 * it at a local/staging cluster — never at production data.
 *
 * Status: written but NOT executed by its author (no MongoDB available in
 * the authoring environment). Treat its first run as part of staging
 * sign-off. Test 3 is a documented KNOWN RISK probe: it is expected to FAIL
 * today (cashbox balance check-then-insert is not serialised across
 * concurrent transactions — see the final report), and should pass only
 * after the cashbox-serialisation decision is implemented.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import mongoose from 'mongoose';

const URI = process.env.LIVE_MONGO_URI;
const dbName = `loan_concurrency_test_${Math.random().toString(36).slice(2, 8)}`;

describe.skipIf(!URI)('LIVE: سلفة العميل — التزامن على MongoDB حقيقي', () => {
  let svc; let Customer; let Cash; let Loan; let Activity; let Audit;

  const seedCash = (n) => Cash.create({ type: 'in', amount: n, reason: 'seed', refType: 'manual', date: new Date() });
  const bal = async () => (await Cash.aggregate([{ $group: { _id: null, b: { $sum: { $cond: [{ $eq: ['$type', 'in'] }, '$amount', { $multiply: ['$amount', -1] }] } } } }]))[0]?.b || 0;

  beforeAll(async () => {
    await mongoose.connect(URI, { dbName });
    [{ default: Customer }, { default: Cash }, { default: Loan }, { default: Activity }, { default: Audit }] = await Promise.all([
      import('../../src/models/Customer.js'), import('../../src/models/CashboxTransaction.js'), import('../../src/models/CustomerLoan.js'),
      import('../../src/models/ActivityLog.js'), import('../../src/models/AuditLog.js'),
    ]);
    svc = await import('../../src/services/customerLoan.service.js');
    // Collections must exist before the first transaction touches them, and unique indexes must be built.
    await Promise.all([Customer, Cash, Loan, Activity, Audit].map((m) => m.createCollection().catch(() => {}).then(() => m.syncIndexes())));
  }, 60_000);

  afterAll(async () => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }, 60_000);

  it('1) نفس المفتاح 10 مرات بالتوازي ⇒ سجل واحد وحركة صندوق واحدة', async () => {
    const c = await Customer.create({ name: 'idem' });
    const calls = Array.from({ length: 10 }, () => svc.createCustomerLoan({ customerId: String(c._id), amount: 100, type: 'from_customer', idempotencyKey: 'live-k1' }));
    const out = await Promise.allSettled(calls);
    expect(out.filter((o) => o.status === 'rejected').map((o) => o.reason?.message)).toEqual([]);
    expect(await Loan.countDocuments({ customerId: c._id })).toBe(1);
    expect(await Cash.countDocuments({ refType: 'customer_loan', type: 'in' })).toBe(1);
  }, 60_000);

  it('2) حذف نفس السلفة مرتين بالتوازي ⇒ نجاح واحد، وتدقيق/نشاط واحد فقط للحذف', async () => {
    const c = await Customer.create({ name: 'del' });
    const l = await svc.createCustomerLoan({ customerId: String(c._id), amount: 50, type: 'from_customer', idempotencyKey: 'live-k2' });
    const out = await Promise.allSettled([svc.deleteCustomerLoan(String(l._id)), svc.deleteCustomerLoan(String(l._id))]);
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    expect(await Audit.countDocuments({ action: 'customer.advanceReceived.delete', entityId: l._id })).toBe(1);
    expect(await Loan.countDocuments({ _id: l._id })).toBe(0);
  }, 60_000);

  it('3) [KNOWN RISK] سلف للعميل متزامنة أكبر من رصيد الصندوق ⇒ الصندوق لازم ما يبقاش بالسالب', async () => {
    await Cash.deleteMany({});
    await seedCash(100);
    const customers = await Promise.all(Array.from({ length: 8 }, (_, i) => Customer.create({ name: `race${i}` })));
    const out = await Promise.allSettled(customers.map((c, i) => svc.createCustomerLoan({ customerId: String(c._id), amount: 60, type: 'to_customer', idempotencyKey: `live-race-${i}` })));
    const ok = out.filter((o) => o.status === 'fulfilled').length;
    console.warn(`[live] ${ok} of 8 concurrent 60-unit loans succeeded against a 100-unit cashbox; balance = ${await bal()}`);
    expect(await bal()).toBeGreaterThanOrEqual(0);
  }, 60_000);
});
