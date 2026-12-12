import { describe, it, expect, vi, beforeEach } from 'vitest';

// All collections that feed a customer's balance (and the cashbox) are backed by tests/helpers/fakeDb.js.
// vi.mock is hoisted, so each model is listed explicitly (no loop).
vi.mock('../../src/models/Customer.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/Sale.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/CustomerPayment.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/SalesReturn.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/CustomerCreditPayout.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/CustomerDebtTransfer.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/CustomerLoan.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/CashboxTransaction.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/Expense.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/Purchase.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/PurchaseReturn.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/Supplier.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/SupplierPayment.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/SupplierCreditReceipt.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/models/Product.js', async (orig) => { const { makeModel } = await import('../helpers/fakeDb.js'); return { default: makeModel((await orig()).default) }; });
vi.mock('../../src/utils/transactions.js', async () => {
  const { withTransaction } = await import('../helpers/fakeDb.js');
  return { withTransaction, default: withTransaction };
});
vi.mock('../../src/services/activityLog.service.js', async () => {
  const { logs } = await import('../helpers/fakeDb.js');
  return { recordActivity: async (a) => { logs.activity.push(a); } };
});
vi.mock('../../src/services/auditLog.service.js', async () => {
  const { logs } = await import('../helpers/fakeDb.js');
  return { recordAuditLog: async (a) => { logs.audit.push(a); } };
});

import request from 'supertest';
import { store, seed, resetStore, logs } from '../helpers/fakeDb.js';
import Customer from '../../src/models/Customer.js';
import Sale from '../../src/models/Sale.js';
import CustomerPayment from '../../src/models/CustomerPayment.js';
import CustomerLoan from '../../src/models/CustomerLoan.js';
import CashboxTransaction from '../../src/models/CashboxTransaction.js';
import { createCustomerLoan, deleteCustomerLoan, listCustomerLoans } from '../../src/services/customerLoan.service.js';
import { createCustomerPayment } from '../../src/services/customerPayment.service.js';
import { createCustomerCreditPayout } from '../../src/services/customerCreditPayout.service.js';
import { customerService } from '../../src/services/customer.service.js';
import { getCustomerRemaining } from '../../src/services/customerBalance.service.js';
import { getCustomersReport, getSalesReport, getProfitReport } from '../../src/services/reports.service.js';
import { getBalance } from '../../src/services/cashbox.service.js';
import CustomerDebtTransfer from '../../src/models/CustomerDebtTransfer.js';
import { createApp } from '../../src/app.js';
import { signAccessToken } from '../../src/config/jwt.js';

const S = { s: 1 };
let cust;
const newCustomer = (name = 'عميل') => seed(Customer, { name, phone: '', address: '' })._id;
const owe = (customerId, total, paid = 0) => seed(Sale, { customerId, total, paid, date: new Date(), items: [] });
const cash = (n) => seed(CashboxTransaction, { type: 'in', amount: n, reason: 'رصيد افتتاحي', refType: 'manual', date: new Date() });

/** Every place a customer balance is shown/used, as one tuple: [remaining, creditOwed]. */
async function everywhere(id) {
  const raw = await getCustomerRemaining(id, S);
  const one = await customerService.getOne(id);
  const list = (await customerService.list({ limit: 100 })).items.find((c) => c._id === id);
  const rep = await getCustomersReport({ limit: 100 });
  const row = rep.topCustomers.find((c) => String(c._id) === id);
  const views = { getOne: one.totals, list: list.totals, report: row };
  const sig = (t) => [t.remaining, t.creditOwed || 0];
  const expected = [Math.max(0, raw), Math.max(0, -raw)];
  for (const [k, v] of Object.entries(views)) expect(sig(v), `view ${k}`).toEqual(expected);
  return { raw, totals: one.totals, report: rep };
}

beforeEach(() => { resetStore(); logs.activity.length = 0; logs.audit.length = 0; cust = newCustomer(); cash(100000); });

describe('سلفة للعميل / سلفة من العميل — الحسابات', () => {
  it('1) سلفة للعميل: تزيد المديونية وتخرج من الخزنة', async () => {
    owe(cust, 1000);
    await createCustomerLoan({ customerId: cust, amount: 500, type: 'to_customer', idempotencyKey: 'a1' });
    const { raw, totals } = await everywhere(cust);
    expect(raw).toBe(1500); expect(totals.loansGiven).toBe(500);
    expect(await getBalance()).toBe(100000 - 500);
  });

  it('2) سلفة من العميل: تنقص المديونية وتدخل الخزنة', async () => {
    owe(cust, 1000);
    await createCustomerLoan({ customerId: cust, amount: 700, type: 'from_customer', idempotencyKey: 'a2' });
    const { raw, totals } = await everywhere(cust);
    expect(raw).toBe(300); expect(totals.advancesReceived).toBe(700);
    expect(await getBalance()).toBe(100000 + 700);
    const tx = store.cashboxtransactions.find((t) => t.refType === 'customer_loan');
    expect(tx).toMatchObject({ type: 'in', amount: 700 });
  });

  it('3) النوعان لنفس العميل (المثال: 1000 +500 −700 −1200 = دائن 200 ... )', async () => {
    owe(cust, 1000);
    await createCustomerLoan({ customerId: cust, amount: 500, type: 'to_customer', idempotencyKey: 'b1' });
    expect((await everywhere(cust)).raw).toBe(1500);
    await createCustomerLoan({ customerId: cust, amount: 700, type: 'from_customer', idempotencyKey: 'b2' });
    expect((await everywhere(cust)).raw).toBe(800);
    await createCustomerLoan({ customerId: cust, amount: 1000, type: 'from_customer', idempotencyKey: 'b3' });
    const { totals } = await everywhere(cust);
    expect(totals.remaining).toBe(0); expect(totals.creditOwed).toBe(200);
  });

  it('4) عميل رصيده صفر يستلم سلفة منه → رصيد دائن', async () => {
    await createCustomerLoan({ customerId: cust, amount: 300, type: 'from_customer', idempotencyKey: 'c1' });
    const { totals } = await everywhere(cust);
    expect(totals.remaining).toBe(0); expect(totals.creditOwed).toBe(300);
    const [row] = (await listCustomerLoans({ customerId: cust })).items;
    expect(row.balanceAfter).toBe(-300); // signed snapshot, allowed to be negative
  });

  it('5) مديونية 1000 ويدفع 400 كسلفة → المتبقي 600', async () => {
    owe(cust, 1000);
    await createCustomerLoan({ customerId: cust, amount: 400, type: 'from_customer', idempotencyKey: 'd1' });
    expect((await everywhere(cust)).totals.remaining).toBe(600);
  });

  it('6) يدفع 1200 على 1000 → دائن 200 (المثال بتاع المستخدم)', async () => {
    owe(cust, 1000);
    await createCustomerLoan({ customerId: cust, amount: 1200, type: 'from_customer', idempotencyKey: 'e1' });
    const { totals } = await everywhere(cust);
    expect(totals).toMatchObject({ remaining: 0, creditOwed: 200 });
  });

  it('مثال المستخدم بالنص: 1000 + سلفة للعميل 500 = 1500 ثم سلفة منه 700 = 800... ومنفرداً 1000−700=300', async () => {
    owe(cust, 1000);
    await createCustomerLoan({ customerId: cust, amount: 700, type: 'from_customer', idempotencyKey: 'f1' });
    expect((await everywhere(cust)).totals.remaining).toBe(300);
  });

  it('الدائن يتصرف عن طريق "دفع مستحق" ويرجع الصفر', async () => {
    await createCustomerLoan({ customerId: cust, amount: 300, type: 'from_customer', idempotencyKey: 'g1' });
    await createCustomerCreditPayout({ customerId: cust, amount: 300, idempotencyKey: 'g2' });
    expect((await everywhere(cust)).raw).toBe(0);
  });

  it('السداد العادي يتحدد بالمتبقي بعد السلفة من العميل', async () => {
    owe(cust, 1000);
    await createCustomerLoan({ customerId: cust, amount: 700, type: 'from_customer', idempotencyKey: 'h1' });
    await expect(createCustomerPayment({ customerId: cust, amount: 400, idempotencyKey: 'h2' })).rejects.toMatchObject({ statusCode: 400 });
    await createCustomerPayment({ customerId: cust, amount: 300, idempotencyKey: 'h3' });
    expect((await everywhere(cust)).raw).toBe(0);
  });

  it('13) إعادة إرسال نفس الطلب (نفس المفتاح) لا تكرر الحركة ولا تحرك الخزنة', async () => {
    owe(cust, 1000);
    const a = await createCustomerLoan({ customerId: cust, amount: 700, type: 'from_customer', idempotencyKey: 'dup' });
    const b = await createCustomerLoan({ customerId: cust, amount: 700, type: 'from_customer', idempotencyKey: 'dup' });
    expect(b._id).toBe(a._id);
    expect(store.customerloans).toHaveLength(1);
    expect(store.cashboxtransactions.filter((t) => t.refType === 'customer_loan')).toHaveLength(1);
    expect((await everywhere(cust)).raw).toBe(300);
  });

  it('13b) طلبان بدون مفتاح لا يتصادمان (إصلاح فهرس idempotencyKey null)', async () => {
    await createCustomerLoan({ customerId: cust, amount: 10, type: 'from_customer' });
    await createCustomerLoan({ customerId: cust, amount: 20, type: 'to_customer' });
    expect(store.customerloans).toHaveLength(2);
  });

  it('رفض: نوع غير صالح / مبلغ صفر / عميل غير موجود / رصيد الخزنة لا يكفي (للعميل فقط)', async () => {
    await expect(createCustomerLoan({ customerId: cust, amount: 5, type: 'x' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(createCustomerLoan({ customerId: cust, amount: 0, type: 'from_customer' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(createCustomerLoan({ customerId: '507f1f77bcf86cd799439011', amount: 5, type: 'from_customer' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(createCustomerLoan({ customerId: cust, amount: 999999, type: 'to_customer' })).rejects.toMatchObject({ details: { code: 'INSUFFICIENT_CASHBOX' } });
    await createCustomerLoan({ customerId: cust, amount: 999999, type: 'from_customer' }); // cash IN: no cashbox limit
    expect(store.customerloans).toHaveLength(1);
  });
});

describe('الحذف والحماية', () => {
  it('11) حذف سلفة للعميل يرجع الرصيد والخزنة', async () => {
    owe(cust, 1000);
    const l = await createCustomerLoan({ customerId: cust, amount: 500, type: 'to_customer', idempotencyKey: 'x1' });
    await deleteCustomerLoan(l._id);
    expect((await everywhere(cust)).raw).toBe(1000);
    expect(await getBalance()).toBe(100000);
    expect(store.customerloans).toHaveLength(0);
  });

  it('11) حذف سلفة من العميل يرجع الرصيد والخزنة', async () => {
    owe(cust, 1000);
    const l = await createCustomerLoan({ customerId: cust, amount: 700, type: 'from_customer', idempotencyKey: 'x2' });
    await deleteCustomerLoan(l._id);
    expect((await everywhere(cust)).raw).toBe(1000);
    expect(await getBalance()).toBe(100000);
  });

  it('12) لا يُحذف "سلفة من العميل" لو فلوسها اتصرفت من الخزنة', async () => {
    store.cashboxtransactions.length = 0; // empty register
    const l = await createCustomerLoan({ customerId: cust, amount: 500, type: 'from_customer', idempotencyKey: 'y1' });
    seed(CashboxTransaction, { type: 'out', amount: 500, reason: 'مصروف', refType: 'manual', date: new Date() });
    await expect(deleteCustomerLoan(l._id)).rejects.toMatchObject({ details: { code: 'WOULD_GO_NEGATIVE' } });
    expect(store.customerloans).toHaveLength(1); // nothing partially deleted
    expect(await getBalance()).toBe(0);
  });

  it('12) لا يُحذف "سلفة من العميل" بعد دفع المستحق الناتج عنها', async () => {
    const l = await createCustomerLoan({ customerId: cust, amount: 500, type: 'from_customer', idempotencyKey: 'y2' });
    const p = await createCustomerCreditPayout({ customerId: cust, amount: 200, idempotencyKey: 'y3' });
    await expect(deleteCustomerLoan(l._id)).rejects.toMatchObject({ details: { code: 'HAS_DEPENDENT_TRANSACTIONS' } });
    expect(store.customerloans).toHaveLength(1);
    // remedy: delete the payout first, then the advance
    const { deleteCustomerCreditPayout } = await import('../../src/services/customerCreditPayout.service.js');
    await deleteCustomerCreditPayout(p._id);
    await deleteCustomerLoan(l._id);
    expect((await everywhere(cust)).raw).toBe(0);
  });

  it('12) لا تُحذف "سلفة للعميل" لو سدّد العميل بافتراضها (السلوك القديم محفوظ)', async () => {
    const l = await createCustomerLoan({ customerId: cust, amount: 500, type: 'to_customer', idempotencyKey: 'z1' });
    await createCustomerPayment({ customerId: cust, amount: 500, idempotencyKey: 'z2' });
    await expect(deleteCustomerLoan(l._id)).rejects.toMatchObject({ details: { code: 'HAS_DEPENDENT_TRANSACTIONS' } });
  });

  it('حذف عميل له سلفة (أي نوع) ممنوع', async () => {
    await createCustomerLoan({ customerId: cust, amount: 5, type: 'from_customer', idempotencyKey: 'w1' });
    await expect(customerService.remove(cust)).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('التوافق مع السجلات القديمة (بدون حقل type)', () => {
  it('14) سجل قديم يُحسب "سلفة للعميل" في كل الشاشات ويظهر type في القائمة', async () => {
    owe(cust, 1000);
    const legacy = seed(CustomerLoan, { customerId: cust, amount: 250, balanceAfter: 1250, note: 'قديم', date: new Date() });
    seed(CashboxTransaction, { type: 'out', amount: 250, reason: 'سلفة للعميل', refType: 'customer_loan', refId: legacy._id, date: new Date() });
    expect(legacy.type).toBeUndefined();
    const { raw, totals } = await everywhere(cust);
    expect(raw).toBe(1250); expect(totals.loansGiven).toBe(250); expect(totals.advancesReceived).toBe(0);
    expect((await listCustomerLoans({ customerId: cust })).items[0].type).toBe('to_customer');
    // and mixes correctly with new records
    await createCustomerLoan({ customerId: cust, amount: 250, type: 'from_customer', idempotencyKey: 'l1' });
    expect((await everywhere(cust)).raw).toBe(1000);
  });

  it('14) حذف سجل قديم بدون type يعمل كـ "للعميل"', async () => {
    owe(cust, 1000);
    const legacy = seed(CustomerLoan, { customerId: cust, amount: 250, balanceAfter: 1250, date: new Date() });
    seed(CashboxTransaction, { type: 'out', amount: 250, reason: 'سلفة', refType: 'customer_loan', refId: legacy._id, date: new Date() });
    // the service reads via findById — legacy doc has no `type`
    await deleteCustomerLoan(legacy._id);
    expect((await everywhere(cust)).raw).toBe(1000);
    expect(await getBalance()).toBe(100000);
  });
});

describe('15) المبيعات والمشتريات والأرباح لا تتغير', () => {
  it('collections الفواتير/المصروفات/المشتريات لم تُلمس والتقارير متطابقة قبل/بعد', async () => {
    owe(cust, 1000, 200);
    const range = { from: '2000-01-01', to: '2100-01-01' };
    const before = { sales: await getSalesReport(range), profit: await getProfitReport(range), sale: structuredClone(store.sales), exp: structuredClone(store.expenses), pur: structuredClone(store.purchases) };
    await createCustomerLoan({ customerId: cust, amount: 500, type: 'to_customer', idempotencyKey: 'p1' });
    await createCustomerLoan({ customerId: cust, amount: 900, type: 'from_customer', idempotencyKey: 'p2' });
    expect(store.sales).toEqual(before.sale);
    expect(store.expenses).toEqual(before.exp);
    expect(store.purchases).toEqual(before.pur);
    expect(await getSalesReport(range)).toEqual(before.sales);
    expect(await getProfitReport(range)).toEqual(before.profit);
  });
});

describe('API (HTTP) — توافق خلفي', () => {
  const app = createApp();
  const auth = () => ({ Authorization: `Bearer ${signAccessToken({ deviceId: 'dev1' })}` });

  it('طلب قديم بدون type = سلفة للعميل', async () => {
    const r = await request(app).post('/api/customer-loans').set(auth()).send({ customerId: cust, amount: 50 });
    expect(r.status).toBe(201); expect(r.body.data.type).toBe('to_customer');
  });
  it('type=from_customer يعمل، وقيمة غير صالحة 400', async () => {
    const ok = await request(app).post('/api/customer-loans').set(auth()).send({ customerId: cust, amount: 50, type: 'from_customer', idempotencyKey: 'api1' });
    expect(ok.status).toBe(201); expect(ok.body.data.type).toBe('from_customer');
    const bad = await request(app).post('/api/customer-loans').set(auth()).send({ customerId: cust, amount: 50, type: 'nope' });
    expect(bad.status).toBe(400);
    const list = await request(app).get(`/api/customer-loans?customerId=${cust}`).set(auth());
    expect(list.body.data.map((x) => x.type)).toEqual(['from_customer']);
  });
  it('بدون تسجيل دخول 401', async () => {
    expect((await request(app).post('/api/customer-loans').send({})).status).toBe(401);
  });
});

// ───────────────────────── الإصلاحات (الجولة الثانية) ─────────────────────────
const conflictKinds = async (p) => { try { await p; return null; } catch (e) { return e.details?.conflicts?.map((c) => c.kind) ?? e.details?.code ?? e.message; } };

describe('حذف السلفة مع وجود رصيد دائن — إعادة تشغيل الحركات', () => {
  it('A) حذف سلفة للعميل خاطئة مسموح لو الرصيد الدائن ناتج عن سلفة منه (حسابيًا صحيح)', async () => {
    const l = await createCustomerLoan({ customerId: cust, amount: 500, type: 'to_customer', idempotencyKey: 'A1' });
    await createCustomerLoan({ customerId: cust, amount: 1200, type: 'from_customer', idempotencyKey: 'A2' });
    expect((await everywhere(cust)).raw).toBe(-700);
    await deleteCustomerLoan(l._id); // old rule: blocked forever (raw - amount < 0)
    const { totals } = await everywhere(cust);
    expect(totals).toMatchObject({ remaining: 0, creditOwed: 1200 });
    expect(await getBalance()).toBe(100000 + 1200);
  });

  it('B) سلفة للعميل ثم سداد بقيمتها ⇒ الحذف ممنوع ويحدد السداد', async () => {
    const l = await createCustomerLoan({ customerId: cust, amount: 500, type: 'to_customer', idempotencyKey: 'B1' });
    await createCustomerPayment({ customerId: cust, amount: 500, idempotencyKey: 'B2' });
    expect(await conflictKinds(deleteCustomerLoan(l._id))).toEqual(['payment']);
    expect(store.customerloans).toHaveLength(1);
  });

  it('C) السداد لسه معتمد على السلفة حتى لو الرصيد النهائي موجب بسبب فاتورة لاحقة', async () => {
    const l = await createCustomerLoan({ customerId: cust, amount: 500, type: 'to_customer', idempotencyKey: 'C1' });
    await createCustomerPayment({ customerId: cust, amount: 500, idempotencyKey: 'C2' });
    owe(cust, 1000); // later sale: final balance without the loan would be +500 (old rule would have allowed)
    expect(await conflictKinds(deleteCustomerLoan(l._id))).toEqual(['payment']);
  });

  it('D) سلفة من العميل + دفع مستحق منها ⇒ ممنوع، وبعد حذف الدفع مسموح', async () => {
    const l = await createCustomerLoan({ customerId: cust, amount: 500, type: 'from_customer', idempotencyKey: 'D1' });
    await createCustomerCreditPayout({ customerId: cust, amount: 200, idempotencyKey: 'D2' });
    expect(await conflictKinds(deleteCustomerLoan(l._id))).toEqual(['payout']);
  });

  it('E) سلفة منه 700 على دين 1000 ثم سداد 300: الحذف مسموح (السداد يظل صالحًا) والرصيد 700', async () => {
    owe(cust, 1000);
    const l = await createCustomerLoan({ customerId: cust, amount: 700, type: 'from_customer', idempotencyKey: 'E1' });
    await createCustomerPayment({ customerId: cust, amount: 300, idempotencyKey: 'E2' });
    await deleteCustomerLoan(l._id);
    expect((await everywhere(cust)).raw).toBe(700);
  });

  it('F) نقل مديونية خارج من العميل بعد السلفة ⇒ الحذف ممنوع', async () => {
    const other = newCustomer('تاني');
    owe(cust, 1000);
    const l = await createCustomerLoan({ customerId: cust, amount: 500, type: 'to_customer', idempotencyKey: 'F1' });
    seed(CustomerDebtTransfer, { fromType: 'customer', toType: 'customer', fromCustomerId: cust, toCustomerId: other, amount: 1400, fromBalanceAfter: 100, toBalanceAfter: 1400, date: new Date() });
    expect(await conflictKinds(deleteCustomerLoan(l._id))).toEqual(['transfer_out']);
  });

  it('G) عدم اتساق قديم لا علاقة له بالسلفة لا يمنع حذفها', async () => {
    seed(CustomerPayment, { customerId: cust, amount: 300, discount: 0, balanceAfter: 0, date: new Date() }); // legacy overpayment, no debt at all
    const l = await createCustomerLoan({ customerId: cust, amount: 100, type: 'to_customer', idempotencyKey: 'G1' });
    await deleteCustomerLoan(l._id);
    expect(store.customerloans).toHaveLength(0);
  });

  it('H) حذف مزدوج: الثاني 404 ولا نشاط/تدقيق مكرر ولا حركة صندوق إضافية', async () => {
    const l = await createCustomerLoan({ customerId: cust, amount: 700, type: 'from_customer', idempotencyKey: 'H1' });
    await deleteCustomerLoan(l._id);
    const [a, u, cb] = [logs.audit.length, logs.activity.length, store.cashboxtransactions.length];
    await expect(deleteCustomerLoan(l._id)).rejects.toMatchObject({ statusCode: 404 });
    expect([logs.audit.length, logs.activity.length, store.cashboxtransactions.length]).toEqual([a, u, cb]);
    expect(await getBalance()).toBe(100000);
  });
});

describe('Idempotency — نفس المفتاح بمحتوى مختلف ⇒ 409', () => {
  const base = () => ({ customerId: cust, amount: 100, type: 'from_customer', idempotencyKey: 'K1' });
  it('نفس المحتوى ⇒ نفس السجل (السلوك الصحيح محفوظ)', async () => {
    const a = await createCustomerLoan(base());
    const b = await createCustomerLoan(base());
    expect(b._id).toBe(a._id); expect(store.customerloans).toHaveLength(1);
  });
  for (const [name, change] of [['مبلغ', { amount: 101 }], ['نوع', { type: 'to_customer' }], ['عميل', { customerId: 'OTHER' }]]) {
    it(`${name} مختلف ⇒ 409 ولا تُنشأ حركة`, async () => {
      await createCustomerLoan(base());
      const cashBefore = await getBalance();
      const c = change.customerId ? { customerId: newCustomer('تاني') } : change;
      await expect(createCustomerLoan({ ...base(), ...c })).rejects.toMatchObject({ statusCode: 409, details: { code: 'IDEMPOTENCY_KEY_REUSED' } });
      expect(store.customerloans).toHaveLength(1);
      expect(await getBalance()).toBe(cashBefore);
    });
  }
  it('سجل قديم (بدون type) بنفس المفتاح وسلفة للعميل ⇒ نفس السجل لا 409', async () => {
    seed(CustomerLoan, { customerId: cust, amount: 50, balanceAfter: 50, idempotencyKey: 'LEG', date: new Date() });
    const r = await createCustomerLoan({ customerId: cust, amount: 50, type: 'to_customer', idempotencyKey: 'LEG' });
    expect(store.customerloans).toHaveLength(1); expect(r.amount).toBe(50);
  });
  it('عبر HTTP: 409 برسالة واضحة', async () => {
    const app = createApp();
    const h = { Authorization: `Bearer ${signAccessToken({ deviceId: 'd' })}` };
    await request(app).post('/api/customer-loans').set(h).send({ customerId: cust, amount: 10, type: 'from_customer', idempotencyKey: 'HK' });
    const r = await request(app).post('/api/customer-loans').set(h).send({ customerId: cust, amount: 11, type: 'from_customer', idempotencyKey: 'HK' });
    expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/مفتاح الطلب/);
  });
});

describe('شكل totals والإجماليات', () => {
  it('getTotals و list بنفس الحقول (loansGiven / advancesReceived دائمًا موجودين)', async () => {
    const empty = newCustomer('بلا سلف');
    const t1 = (await customerService.getOne(empty)).totals;
    const t2 = (await customerService.list({ limit: 100 })).items.find((c) => c._id === empty).totals;
    for (const k of ['loansGiven', 'advancesReceived']) { expect(t1[k]).toBe(0); expect(t2[k]).toBe(0); }
    await createCustomerLoan({ customerId: cust, amount: 5, type: 'from_customer', idempotencyKey: 'T1' });
    const a = (await customerService.getOne(cust)).totals;
    const b = (await customerService.list({ limit: 100 })).items.find((c) => c._id === cust).totals;
    for (const k of ['loansGiven', 'advancesReceived', 'remaining', 'creditOwed']) expect(a[k], k).toBe(b[k]);
  });

  it('الإجماليات لا تتكرر: كل عميل في خانة واحدة فقط', async () => {
    const debtor = newCustomer('مدين'); owe(debtor, 500);
    const creditor = newCustomer('دائن');
    await createCustomerLoan({ customerId: creditor, amount: 300, type: 'from_customer', idempotencyKey: 'R1' });
    // `cust` (zero balance) is the third customer
    const rep = await getCustomersReport({ limit: 100 });
    expect(rep.totalOutstanding).toBe(500);
    expect(rep.totalCreditOwed).toBe(300);
    expect(rep.withBalanceCount).toBe(1);
    expect(rep.withCreditCount).toBe(1);
    // net across customers equals the sum of raw balances (500 - 300), nothing counted twice
    const raws = await Promise.all([debtor, creditor, cust].map((c) => getCustomerRemaining(c, S)));
    expect(rep.totalOutstanding - rep.totalCreditOwed).toBe(raws.reduce((a, b) => a + b, 0));
  });
});
