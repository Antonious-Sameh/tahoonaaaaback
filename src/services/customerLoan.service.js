import mongoose from 'mongoose';
import Customer from '../models/Customer.js';
import CustomerLoan from '../models/CustomerLoan.js';
import CashboxTransaction from '../models/CashboxTransaction.js';
import { AppError } from '../middleware/errorHandler.js';
import { isDuplicateKeyError } from '../utils/mongoErrors.js';
import { recordActivity } from './activityLog.service.js';
import { recordAuditLog } from './auditLog.service.js';
import { withTransaction } from '../utils/transactions.js';
import { round2 } from '../models/shared/money.js';
import { getCustomerRemaining } from './customerBalance.service.js';
import { getBalance } from './cashbox.service.js';
import { findDeletionConflicts } from './customerBalanceReplay.service.js';
import { LOAN_TYPES, LOAN_TYPE_TO_CUSTOMER, LOAN_TYPE_FROM_CUSTOMER } from '../models/constants.js';

/**
 * A retry is "the same request" only if it carries the same payload. A key
 * reused with a different customer / amount / type is a client bug (or a
 * stale key after the user edited the form) — answering with the OLD record
 * would tell the user their NEW amount was saved, so it is rejected instead.
 * Legacy records have no stored `type`: they read as 'to_customer'.
 */
function assertSamePayload(existing, { customerId, amountNum, type }) {
  const same = String(existing.customerId) === String(customerId)
    && round2(existing.amount) === amountNum
    && (existing.type || LOAN_TYPE_TO_CUSTOMER) === type;
  if (!same) {
    throw new AppError(
      'مفتاح الطلب ده اتستخدم قبل كده لعملية مختلفة (عميل أو مبلغ أو نوع مختلف) — حدّث الصفحة وراجع سجل السلف قبل ما تعيد المحاولة',
      409,
      { code: 'IDEMPOTENCY_KEY_REUSED' },
    );
  }
  return existing;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

/**
 * "سلفة العميل" — records one of two directions in the same collection:
 *
 *  - 'to_customer' (سلفة للعميل, the default and the only behaviour before
 *    `type` existed): cash leaves the register and the customer owes more.
 *    Unconditional w.r.t. the customer's balance; the only constraint is the
 *    cashbox itself (can't hand out more than is in it).
 *  - 'from_customer' (سلفة من العميل): the customer pays the shop ahead.
 *    Cash ENTERS the register (so no cashbox-sufficiency check) and the
 *    customer's balance goes DOWN; if it passes zero the excess shows up as
 *    `creditOwed` through the normal floor-at-zero logic. Unlike a
 *    CustomerPayment it is deliberately NOT capped at what they owe.
 *
 * Both write exactly one CustomerLoan + one CashboxTransaction (refType
 * 'customer_loan', direction carried by the transaction's in/out) inside
 * one transaction, so the cashbox and the balance can never disagree.
 *
 * Idempotency: a retry carrying the same `idempotencyKey` returns the
 * record already created instead of creating (and moving cash) twice. When
 * no key is given the field is OMITTED from the document (not stored as
 * null) so the sparse unique index never collides between keyless records.
 */
export async function createCustomerLoan({ customerId, amount, note, idempotencyKey, type = LOAN_TYPE_TO_CUSTOMER }) {
  if (!customerId || !mongoose.isValidObjectId(customerId)) {
    throw new AppError('معرّف عميل غير صالح', 400);
  }
  if (!LOAN_TYPES.includes(type)) {
    throw new AppError('نوع السلفة غير صالح', 400);
  }
  const isReceived = type === LOAN_TYPE_FROM_CUSTOMER;

  const amountNum = round2(Number(amount));
  if (Number.isNaN(amountNum) || amountNum <= 0) {
    throw new AppError('قيمة السلفة يجب أن تكون أكبر من صفر', 400);
  }

  const key = idempotencyKey && String(idempotencyKey).trim() ? String(idempotencyKey).trim() : null;

  const loan = await withTransaction(async (session) => {
    if (key) {
      const existing = await CustomerLoan.findOne({ idempotencyKey: key }).session(session);
      if (existing) return assertSamePayload(existing, { customerId, amountNum, type });
    }

    const customer = await Customer.findById(customerId).session(session);
    if (!customer) throw new AppError('العميل غير موجود', 404);

    if (!isReceived) {
      const cashboxBalance = await getBalance(session);
      if (amountNum > cashboxBalance) {
        throw new AppError('رصيد الصندوق غير كافٍ لصرف هذه السلفة', 400, { code: 'INSUFFICIENT_CASHBOX' });
      }
    }

    // Signed raw balance (positive = customer owes us, negative = we owe
    // them). to_customer adds, from_customer subtracts.
    const currentRemaining = await getCustomerRemaining(customer._id, session);
    const balanceAfter = round2(isReceived ? currentRemaining - amountNum : currentRemaining + amountNum);

    const doc = { customerId: customer._id, type, amount: amountNum, balanceAfter, note: note || '' };
    if (key) doc.idempotencyKey = key;

    let created;
    try {
      [created] = await CustomerLoan.create([doc], { session });
    } catch (err) {
      // Rare race: two requests with the same idempotencyKey both passed
      // the findOne check above and both reached create() — the sparse
      // unique index catches it here.
      if (key && isDuplicateKeyError(err)) {
        const raced = await CustomerLoan.findOne({ idempotencyKey: key }).session(session);
        if (raced) return assertSamePayload(raced, { customerId, amountNum, type });
      }
      throw err;
    }

    await CashboxTransaction.create(
      [{
        type: isReceived ? 'in' : 'out',
        amount: amountNum,
        reason: isReceived ? `سلفة من العميل ${customer.name}` : `سلفة للعميل ${customer.name}`,
        refType: 'customer_loan',
        refId: created._id,
        date: created.date,
      }],
      { session },
    );

    await recordActivity(
      {
        type: 'customer',
        description: isReceived
          ? `تم استلام سلفة من العميل ${customer.name} بمبلغ ${amountNum}`
          : `تم صرف سلفة للعميل ${customer.name} بمبلغ ${amountNum}`,
        amount: amountNum,
        refId: created._id,
      },
      { session },
    );

    await recordAuditLog(
      {
        action: isReceived ? 'customer.advanceReceived.create' : 'customer.loan.create',
        entityType: 'CustomerLoan',
        entityId: created._id,
        values: { customerId: customer._id, type, amount: amountNum, balanceBefore: currentRemaining, balanceAfter },
      },
      { session },
    );

    return created;
  });

  return loan;
}

/** Matches the shape of listCustomerCreditPayouts: paginated, newest first, scoped to one customer. */
export async function listCustomerLoans({ customerId, page = 1, limit = DEFAULT_PAGE_SIZE } = {}) {
  if (!customerId || !mongoose.isValidObjectId(customerId)) {
    throw new AppError('معرّف عميل غير صالح', 400);
  }

  const pageNum = Math.max(1, Math.trunc(Number(page)) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(Number(limit)) || DEFAULT_PAGE_SIZE));
  const skip = (pageNum - 1) * pageSize;

  const [{ items, totalCount }] = await CustomerLoan.aggregate([
    { $match: { customerId: new mongoose.Types.ObjectId(customerId) } },
    { $sort: { date: -1 } },
    // Aggregation bypasses Mongoose defaults: surface legacy records (no
    // stored `type`) as 'to_customer' so API consumers never see a gap.
    { $addFields: { type: { $ifNull: ['$type', LOAN_TYPE_TO_CUSTOMER] } } },
    {
      $facet: {
        items: [{ $skip: skip }, { $limit: pageSize }],
        totalCount: [{ $count: 'count' }],
      },
    },
  ]);

  const total = totalCount[0]?.count || 0;
  return {
    items,
    pagination: { page: pageNum, limit: pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  };
}

/**
 * Deletes a record AND its linked cashbox transaction together, all inside
 * ONE transaction — the record is re-read INSIDE it (never trusted from
 * before the transaction started), so a record already deleted by a
 * concurrent request is a clean 404 and writes no second activity/audit
 * entry, and every guard below is computed from the same snapshot as the
 * delete itself.
 *
 * Guards (a negative balance is NOT a reason to refuse by itself — an
 * advance larger than the debt is a legitimate credit):
 *  1. 'from_customer' only: the cashbox must be able to give the cash back
 *     (the money may already have been spent). Deleting a 'to_customer'
 *     'out' only ever adds cash back.
 *  2. Either type: no LATER operation of this customer may become invalid
 *     without this record — a payment larger than what they would then
 *     owe, a refund (payout) with no credit behind it, a debt transfer
 *     out of / into a balance that would not allow it. See
 *     customerBalanceReplay.service.js for the exact rules. The remedy is
 *     always to delete those later operations first.
 */
export async function deleteCustomerLoan(id) {
  if (!id || !mongoose.isValidObjectId(id)) {
    throw new AppError('معرّف السلفة غير صالح', 400);
  }

  return withTransaction(async (session) => {
    const loan = await CustomerLoan.findById(id).session(session);
    if (!loan) throw new AppError('السلفة غير موجودة', 404);
    const isReceived = loan.type === LOAN_TYPE_FROM_CUSTOMER;

    const customer = await Customer.findById(loan.customerId).session(session);

    if (isReceived) {
      const cashboxBalance = await getBalance(session);
      if (round2(cashboxBalance - loan.amount) < 0) {
        throw new AppError(
          'متقدرش تحذف السلفة دي — الفلوس دي اتصرفت خلاص في حاجة تانية، والصندوق مش هيقدر يستحمل نقصانها دلوقتي',
          400,
          { code: 'WOULD_GO_NEGATIVE' },
        );
      }
    }

    const conflicts = await findDeletionConflicts({ customerId: loan.customerId, excludeLoanId: loan._id, session });
    if (conflicts.length) {
      throw new AppError(
        'متقدرش تحذف السلفة دي — فيه عمليات مالية بعدها على نفس العميل (سداد أو دفع مستحق أو نقل مديونية) اتسجلت بافتراض إن السلفة موجودة، وحذفها هيخلّي رصيده غلط. احذف أو عدّل العمليات دي الأول',
        400,
        { code: 'HAS_DEPENDENT_TRANSACTIONS', conflicts },
      );
    }

    const result = await CustomerLoan.deleteOne({ _id: id }, { session });
    if (result?.deletedCount !== 1) throw new AppError('السلفة غير موجودة', 404);
    await CashboxTransaction.deleteMany({ refType: 'customer_loan', refId: id }, { session });

    await recordActivity(
      {
        type: 'customer',
        description: isReceived
          ? `تم حذف سلفة من العميل ${customer?.name || ''} بمبلغ ${loan.amount}`
          : `تم حذف سلفة بمبلغ ${loan.amount} للعميل ${customer?.name || ''}`,
        amount: loan.amount,
      },
      { session },
    );
    await recordAuditLog(
      {
        action: isReceived ? 'customer.advanceReceived.delete' : 'customer.loan.delete',
        entityType: 'CustomerLoan',
        entityId: loan._id,
        values: { customerId: loan.customerId, type: isReceived ? LOAN_TYPE_FROM_CUSTOMER : LOAN_TYPE_TO_CUSTOMER, amount: loan.amount },
      },
      { session },
    );

    return { success: true };
  });
}
