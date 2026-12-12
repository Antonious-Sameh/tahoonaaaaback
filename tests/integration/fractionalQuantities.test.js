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
vi.mock('../../src/services/sequence.service.js', () => {
  const c = {};
  return { nextSequence: async (key, prefix) => `${prefix}-${String((c[key] = (c[key] || 0) + 1)).padStart(5, '0')}`, default: {} };
});
vi.mock('../../src/services/activityLog.service.js', async () => {
  const { logs } = await import('../helpers/fakeDb.js');
  return { recordActivity: async (a) => { logs.activity.push(a); } };
});
vi.mock('../../src/services/auditLog.service.js', async () => {
  const { logs } = await import('../helpers/fakeDb.js');
  return { recordAuditLog: async (a) => { logs.audit.push(a); } };
});

import { store, seed, resetStore, logs } from '../helpers/fakeDb.js';
import Product from '../../src/models/Product.js';
import Customer from '../../src/models/Customer.js';
import Sale from '../../src/models/Sale.js';
import Supplier from '../../src/models/Supplier.js';
import CashboxTransaction from '../../src/models/CashboxTransaction.js';
import { createSale } from '../../src/services/sale.service.js';
import { createSalesReturn, getReturnableForSale } from '../../src/services/salesReturn.service.js';
import { createPurchase } from '../../src/services/purchase.service.js';
import { createPurchaseReturn } from '../../src/services/purchaseReturn.service.js';
import { getSalesReport, getProfitReport, getInventoryReport } from '../../src/services/reports.service.js';
import { parseQty, roundQty } from '../../src/models/shared/quantity.js';

const prod = (over = {}) => seed(Product, { name: 'منتج', code: 'P1', salePrice: 1000, purchasePrice: 600, quantity: 20, minQuantity: 2, isActive: true, ...over });
const stock = (p) => store.products.find((x) => x._id === p._id).quantity;
const cash = (n = 1000000) => seed(CashboxTransaction, { type: 'in', amount: n, reason: 'رصيد افتتاحي', refType: 'manual', date: new Date() });
const cashSale = (p, q, extra = {}) => createSale({ items: [{ productId: p._id, quantity: q }], paymentMethod: 'cash', ...extra });

beforeEach(() => { resetStore(); logs.activity.length = 0; logs.audit.length = 0; cash(); });

describe('كميات عشرية — البيع', () => {
  it('1) بيع كمية صحيحة 4', async () => {
    const p = prod();
    const s = await cashSale(p, 4);
    expect(s.total).toBe(4000); expect(stock(p)).toBe(16);
  });

  it('2) بيع 3.5 والإجمالي والمخزون (20 − 3.5 = 16.5)', async () => {
    const p = prod();
    const s = await cashSale(p, 3.5);
    expect(s.items[0].quantity).toBe(3.5);
    expect(s.subtotal).toBe(3500); expect(s.total).toBe(3500); expect(stock(p)).toBe(16.5);
  });

  it('3) بيع 3.25 ثم 0.25: 20 → 16.75 → 16.5 ، والإجمالي 3250', async () => {
    const p = prod();
    const s = await cashSale(p, 3.25);
    expect(s.total).toBe(3250); expect(stock(p)).toBe(16.75);
    await cashSale(p, 0.25);
    expect(stock(p)).toBe(16.5);
  });

  it('3b) تسلسل 3.5 ثم 0.25 = 16.25 (مثال المستخدم)', async () => {
    const p = prod();
    await cashSale(p, 3.5); await cashSale(p, 0.25);
    expect(stock(p)).toBe(16.25);
  });

  it('4) بيع 0.5 و 0.25 و 2.75', async () => {
    const p = prod();
    expect((await cashSale(p, 0.5)).total).toBe(500);
    expect((await cashSale(p, 0.25)).total).toBe(250);
    expect((await cashSale(p, 2.75)).total).toBe(2750);
    expect(stock(p)).toBe(20 - 0.5 - 0.25 - 2.75);
  });

  it('5) لا انحراف عشري: 100 عملية بيع 0.1 تترك المخزون 10 بالظبط (كان 10.000000000000002 مع $inc)', async () => {
    const p = prod({ quantity: 20 });
    for (let i = 0; i < 100; i++) await cashSale(p, 0.1);
    expect(stock(p)).toBe(10);
    // وبيع آخر 10 وحدة بالظبط (الحارس لا يرفض بسبب فروق عشرية)
    await cashSale(p, 10);
    expect(stock(p)).toBe(0);
  });

  it('6) الإجمالي مع خصم والسعر المخصص: 3.25 × 10.33 = 33.57 والخصم 3.57', async () => {
    const p = prod({ salePrice: 10.33, purchasePrice: 7.1 });
    const s = await cashSale(p, 3.25, { discount: 3.57 });
    expect(s.subtotal).toBe(33.57); expect(s.total).toBe(30); expect(stock(p)).toBe(16.75);
    // الربح = (10.33−7.1)×3.25 − الخصم
    expect(s.profit).toBe(Math.round((10.4975 - 3.57) * 100) / 100);
  });

  it('7) لا يمكن البيع بأكثر من المتاح (حتى بفارق صغير) ولا يتغير المخزون', async () => {
    const p = prod({ quantity: 2.5 });
    await expect(cashSale(p, 2.501)).rejects.toMatchObject({ statusCode: 400 });
    await expect(cashSale(p, 3)).rejects.toMatchObject({ statusCode: 400 });
    expect(stock(p)).toBe(2.5);
    await cashSale(p, 2.5);
    expect(stock(p)).toBe(0);
    await expect(cashSale(p, 0.001)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('7b) كميات غير صالحة تُرفض ولا تُقرَّب بصمت: 0 / سالب / 1.2345 / نص', async () => {
    const p = prod();
    for (const bad of [0, -1, 1.2345, 'abc', '', null, 0.0004]) {
      await expect(cashSale(p, bad), String(bad)).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(stock(p)).toBe(20);
    expect(store.sales.length).toBe(0);
  });

  it('7c) المخزون الكسري الموجود يُباع كاملاً بكمية صحيحة بدون انحراف (5.3 − 4 = 1.3)', async () => {
    const p = prod({ quantity: 5.3 });
    await cashSale(p, 4);
    expect(stock(p)).toBe(1.3);
    await cashSale(p, 1.3);
    expect(stock(p)).toBe(0);
  });

  it('7d) نفس المنتج في سطرين لا يتجاوز المخزون (الحارس عند الكتابة)', async () => {
    const p = prod({ quantity: 3 });
    await expect(createSale({ items: [{ productId: p._id, quantity: 2 }, { productId: p._id, quantity: 1.5 }], paymentMethod: 'cash' }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(stock(p)).toBe(3); expect(store.sales.length).toBe(0); // rollback
  });
});

describe('كميات عشرية — المرتجعات', () => {
  it('8) مرتجع كسري يعيد نفس الكمية للمخزون، ولا يتجاوز المباع', async () => {
    const p = prod();
    const cust = seed(Customer, { name: 'ع', phone: '', address: '' })._id;
    const s = await createSale({ customerId: cust, items: [{ productId: p._id, quantity: 3.25 }], paymentMethod: 'credit', paid: 0 });
    expect(stock(p)).toBe(16.75);
    const r1 = await createSalesReturn({ saleId: s._id, items: [{ productId: p._id, quantity: 1.25 }], idempotencyKey: 'r1' });
    expect(r1.totalReturnAmount ?? r1.total).toBe(1250);
    expect(stock(p)).toBe(18);
    let info = await getReturnableForSale(s._id);
    expect(info.items[0].availableToReturn).toBe(2);
    expect(info.items[0].alreadyReturnedQuantity).toBe(1.25);
    await expect(createSalesReturn({ saleId: s._id, items: [{ productId: p._id, quantity: 2.001 }], idempotencyKey: 'r2' }))
      .rejects.toMatchObject({ statusCode: 400 });
    await createSalesReturn({ saleId: s._id, items: [{ productId: p._id, quantity: 2 }], idempotencyKey: 'r3' });
    expect(stock(p)).toBe(20);               // رجع بالظبط للمخزون الأصلي
    info = await getReturnableForSale(s._id);
    expect(info.items[0].availableToReturn).toBe(0);
    await expect(createSalesReturn({ saleId: s._id, items: [{ productId: p._id, quantity: 0.001 }], idempotencyKey: 'r4' }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it('8b) مرتجعات 0.1 متكررة لا تُنتج انحراف في المتاح للإرجاع', async () => {
    const p = prod();
    const cust = seed(Customer, { name: 'ع', phone: '', address: '' })._id;
    const s = await createSale({ customerId: cust, items: [{ productId: p._id, quantity: 0.3 }], paymentMethod: 'credit', paid: 0 });
    for (let i = 0; i < 3; i++) await createSalesReturn({ saleId: s._id, items: [{ productId: p._id, quantity: 0.1 }], idempotencyKey: 'k' + i });
    expect((await getReturnableForSale(s._id)).items[0].availableToReturn).toBe(0);
    expect(stock(p)).toBe(20);
  });
});

describe('كميات عشرية — الشراء ومرتجع الشراء', () => {
  it('9) شراء 2.5 ثم مرتجع شراء 1.25 ، ولا يتجاوز المتاح', async () => {
    const p = prod({ quantity: 10 });
    const sup = seed(Supplier, { name: 'م', phone: '', address: '' })._id;
    const pu = await createPurchase({ supplierId: sup, items: [{ productId: p._id, quantity: 2.5, price: 400 }], paymentMethod: 'credit', paid: 0 });
    expect(pu.total).toBe(1000); expect(stock(p)).toBe(12.5);
    await createPurchaseReturn({ purchaseId: pu._id, items: [{ productId: p._id, quantity: 1.25 }], idempotencyKey: 'pr1' });
    expect(stock(p)).toBe(11.25);
    await expect(createPurchaseReturn({ purchaseId: pu._id, items: [{ productId: p._id, quantity: 1.26 }], idempotencyKey: 'pr2' }))
      .rejects.toMatchObject({ statusCode: 400 });
    await createPurchaseReturn({ purchaseId: pu._id, items: [{ productId: p._id, quantity: 1.25 }], idempotencyKey: 'pr3' });
    expect(stock(p)).toBe(10);
  });

  it('9b) شراء 0.1 مرتين على مخزون 0.1 = 0.3 بالظبط', async () => {
    const p = prod({ quantity: 0.1 });
    const sup = seed(Supplier, { name: 'م', phone: '', address: '' })._id;
    await createPurchase({ supplierId: sup, items: [{ productId: p._id, quantity: 0.1, price: 10 }], paymentMethod: 'cash' });
    await createPurchase({ supplierId: sup, items: [{ productId: p._id, quantity: 0.1, price: 10 }], paymentMethod: 'cash' });
    expect(stock(p)).toBe(0.3);
  });

  it('9c) شراء بكمية بأكثر من 3 خانات عشرية يُرفض', async () => {
    const p = prod();
    const sup = seed(Supplier, { name: 'م', phone: '', address: '' })._id;
    await expect(createPurchase({ supplierId: sup, items: [{ productId: p._id, quantity: 1.0001, price: 10 }], paymentMethod: 'cash' }))
      .rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('البيانات القديمة والتقارير', () => {
  it('10) فاتورة ومنتجات قديمة (أعداد صحيحة بدون أي تغيير) تعمل كما كانت: عرض، مرتجع، تقارير', async () => {
    const p = prod({ quantity: 10 });
    const cust = seed(Customer, { name: 'قديم', phone: '', address: '' })._id;
    // فاتورة قديمة كما خُزّنت قبل التعديل
    const old = seed(Sale, { invoiceNumber: 'INV-0001', customerId: cust, items: [{ productId: p._id, name: 'منتج', code: 'P1', price: 1000, cost: 600, quantity: 5 }],
      subtotal: 5000, discount: 0, total: 5000, paid: 0, remaining: 5000, paymentMethod: 'credit', profit: 2000, date: new Date() });
    const info = await getReturnableForSale(old._id);
    expect(info.items[0]).toMatchObject({ originalQuantity: 5, alreadyReturnedQuantity: 0, availableToReturn: 5 });
    await createSalesReturn({ saleId: old._id, items: [{ productId: p._id, quantity: 2 }], idempotencyKey: 'old1' });
    expect(stock(p)).toBe(12);
    await cashSale(p, 4);
    expect(stock(p)).toBe(8);
    expect(Number.isInteger(stock(p))).toBe(true);
  });

  it('11) تقارير المبيعات/الربح/المخزون صحيحة مع الكسور', async () => {
    const p = prod({ quantity: 20 });
    await cashSale(p, 3.5);   // 3500 ، تكلفة 2100 ، ربح 1400
    await cashSale(p, 0.25);  // 250 ، تكلفة 150 ، ربح 100
    const range = { from: new Date(Date.now() - 86400000), to: new Date(Date.now() + 86400000) };
    const sales = await getSalesReport(range);
    const top = sales.bestSellers[0];
    expect(top.grossSold).toBe(3.75); expect(top.total).toBe(3750);
    const profit = await getProfitReport(range);
    expect(profit.revenue ?? profit.grossSales ?? profit.sales).toBeDefined();
    const inv = await getInventoryReport();
    expect(inv.totalQuantity).toBe(16.25);
    expect(inv.items[0].quantity).toBe(16.25);
    expect(inv.items[0].totalValue).toBe(9750);
    expect(JSON.stringify(profit)).toContain('1500');   // الربح 1400 + 100
  });
});

describe('quantity helpers', () => {
  it('parseQty / roundQty', () => {
    expect(parseQty('3.25')).toBe(3.25); expect(parseQty(4)).toBe(4); expect(parseQty(0.001)).toBe(0.001);
    for (const b of [0, -1, '', null, undefined, NaN, Infinity, 1.0005, true, 'x']) expect(parseQty(b)).toBeNull();
    expect(roundQty(0.1 + 0.2)).toBe(0.3); expect(roundQty(5.3 - 4)).toBe(1.3);
  });
});
