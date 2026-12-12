import mongoose from 'mongoose';
import { round2 } from '../models/shared/money.js';
import { LOANS_GIVEN_ACCUMULATOR, ADVANCES_RECEIVED_ACCUMULATOR } from './loanAggregation.js';

/**
 * Single source of truth for "how much does this person (customer or
 * supplier) currently owe / is owed, right now" — used by every service
 * that needs to validate an action against a LIVE balance inside a
 * transaction (recording a payment, recording a return). Mirrors
 * personService.getTotals' remaining formula exactly:
 * transactionsTotal - transactionsPaid - payments - returns + payouts.
 *
 * Generalized from what used to be a Customer-only helper
 * (customerBalance.service.js) once Supplier needed the EXACT same
 * computation for the exact same reason: a supplier payment and a purchase
 * return validated against two separately-duplicated copies of this formula
 * risk drifting apart — the classic bug where either could read a stale,
 * too-generous balance and "succeed" past what's actually owed. One
 * function, parameterized by which models to read, is what prevents that
 * for both Customer and Supplier at once.
 *
 * `PayoutModel` (optional, Customer-only for now — CustomerCreditPayout):
 * money the shop has paid BACK to a person for a creditOwed balance (see
 * customerCreditPayout.service.js). Added back with a `+` because it moves
 * the raw figure toward zero/positive — the opposite direction from
 * `priorReturns`/`priorPayments`, which push it negative (money owed TO the
 * person). This is what lets a settled payout actually bring creditOwed
 * back down instead of leaving it stuck at whatever a return first set it
 * to.
 *
 * `PersonModel` (Customer or Supplier — needed to read `openingBalance`,
 * see those models' own docstrings): folded in as the STARTING term of the
 * whole formula, signed relative to `openingBalancePositiveDirection` (see
 * that param below) — this is what makes an opening balance behave exactly
 * like "one more historical transaction" for every consumer of this
 * function, without it actually being a Sale/Purchase/CashboxTransaction —
 * see Customer.js/Supplier.js's own docstrings for why that matters (it
 * must never touch the cashbox or any sales/profit figure).
 *
 * `openingBalancePositiveDirection` (required whenever `PersonModel` is
 * passed): which of Customer.js/Supplier.js's two `openingBalance.direction`
 * values should contribute POSITIVELY to this raw figure — i.e. push it the
 * same way an ordinary unpaid transaction already does. This is NOT the
 * same value for Customer and Supplier, because "raw positive" itself means
 * opposite things for the two: for a customer it's built from
 * `Sale.total - Sale.paid`, positive when THEY owe US more, so
 * `'they_owe_us'` is what should add. For a supplier it's built from
 * `Purchase.total - Purchase.paid`, positive when WE owe THEM more, so
 * `'we_owe_them'` is what should add — the opposite label from the
 * customer case. Passing the wrong one silently flips every opening
 * balance's effect for that person type (a real, confirmed bug this
 * comment exists to prevent recurring — see
 * /decisions-and-learnings.md): a supplier opening balance recorded as
 * "the shop owes the supplier" would otherwise show up as the supplier
 * owing the shop instead. customerBalance.service.js /
 * supplierBalance.service.js each hardcode the correct value for their own
 * entity type so this can never be passed wrong from a call site.
 *
 * `PaymentModel`'s `discount` (optional, Customer-only for now —
 * CustomerPayment.discount): a settlement/write-off recorded alongside a
 * real payment (see customerPayment.service.js) — reduces this raw figure
 * exactly like `amount` does (both were forgiven-or-collected against the
 * same debt), but is summed as its own separate term here so it's never
 * confused with real cash collected. Safe to sum unconditionally even for
 * models with no such field (SupplierPayment): a missing field contributes
 * nothing to a MongoDB `$sum`, so this is exactly 0 for every supplier.
 *
 * `TransferModel` (optional, Customer-only — CustomerDebtTransfer): debt
 * moved between two customers (see customerDebtTransfer.service.js). For
 * THIS person it contributes `- (transferred OUT of this person) +
 * (transferred IN to this person)` — a pure re-assignment of who owes what,
 * never a payment, never a sale, never a cashbox movement. Must stay
 * identical to personService.js's getTotals/list and reports.service.js's
 * getPersonBalanceReport (this project computes the same balance in four
 * places; every term has to be added to all four in the same change).
 *
 * Transfers can now also involve suppliers (see CustomerDebtTransfer.js):
 * `transferFromField`/`transferToField` say which id fields of the transfer
 * document point at THIS kind of person (customer ids by default, supplier
 * ids for a supplier), and `transferSign` is how a transfer moves THIS kind
 * of person's raw figure. A transfer always means "debt owed TO the shop":
 * out lowers the source's debt, in raises the destination's. For a customer
 * the raw figure is "they owe us" (+1: `+ in - out`, exactly as before). For
 * a supplier the raw figure is "we owe them", so a debt moving onto the
 * supplier REDUCES it (-1: `- in + out`) — never "reuse the customer's sign".
 * Defaults are the customer's values, so existing callers are unchanged.
 *
 * `LoanModel` (optional, Customer-only — CustomerLoan): cash handed to this
 * customer as an unconditional loan/advance (see customerLoan.service.js) —
 * added with a `+`, same direction as an unpaid transaction: it always
 * increases what this person owes, regardless of their balance beforehand.
 * Unlike PayoutModel, it never depends on a creditOwed balance existing.
 *
 * The same model also carries 'from_customer' records (an advance the
 * CUSTOMER paid us) — those SUBTRACT, so `priorLoans` below is signed.
 *
 * `session` is required (not optional) — every caller runs inside a
 * transaction anyway (see withTransaction in the callers), and a balance
 * check for money movement outside a transaction would defeat the whole
 * point of reading it consistently with the write that follows.
 */
export async function getPersonRemaining({ TransactionModel, PaymentModel, ReturnModel, PayoutModel, TransferModel, transferFromField = 'fromCustomerId', transferToField = 'toCustomerId', transferSign = 1, LoanModel, PersonModel, openingBalancePositiveDirection, refField, personId, session }) {
  const [txAgg] = await TransactionModel.aggregate([
    { $match: { [refField]: personId } },
    { $group: { _id: null, total: { $sum: '$total' }, paid: { $sum: '$paid' } } },
  ]).session(session);
  const txTotal = txAgg?.total || 0;
  const txPaid = txAgg?.paid || 0;

  const [paymentsAgg] = await PaymentModel.aggregate([
    { $match: { [refField]: personId } },
    { $group: { _id: null, paid: { $sum: '$amount' }, discount: { $sum: '$discount' } } },
  ]).session(session);
  const priorPayments = paymentsAgg?.paid || 0;
  const priorPaymentDiscounts = paymentsAgg?.discount || 0;

  const [returnsAgg] = await ReturnModel.aggregate([
    { $match: { [refField]: personId } },
    { $group: { _id: null, returned: { $sum: '$totalReturnAmount' } } },
  ]).session(session);
  const priorReturns = returnsAgg?.returned || 0;

  let priorPayouts = 0;
  if (PayoutModel) {
    const [payoutsAgg] = await PayoutModel.aggregate([
      { $match: { [refField]: personId } },
      { $group: { _id: null, paidOut: { $sum: '$amount' } } },
    ]).session(session);
    priorPayouts = payoutsAgg?.paidOut || 0;
  }

  let transferredOut = 0;
  let transferredIn = 0;
  if (TransferModel) {
    const pid = new mongoose.Types.ObjectId(personId);
    const [transfersAgg] = await TransferModel.aggregate([
      { $match: { $or: [{ [transferFromField]: pid }, { [transferToField]: pid }] } },
      {
        $group: {
          _id: null,
          out: { $sum: { $cond: [{ $eq: [`$${transferFromField}`, pid] }, '$amount', 0] } },
          in: { $sum: { $cond: [{ $eq: [`$${transferToField}`, pid] }, '$amount', 0] } },
        },
      },
    ]).session(session);
    transferredOut = transfersAgg?.out || 0;
    transferredIn = transfersAgg?.in || 0;
  }

  let priorLoans = 0;
  if (LoanModel) {
    const [loansAgg] = await LoanModel.aggregate([
      { $match: { [refField]: personId } },
      { $group: { _id: null, loaned: LOANS_GIVEN_ACCUMULATOR, received: ADVANCES_RECEIVED_ACCUMULATOR } },
    ]).session(session);
    // to_customer adds, from_customer subtracts (see loanAggregation.js);
    // records with no `type` (legacy) count as to_customer.
    priorLoans = (loansAgg?.loaned || 0) - (loansAgg?.received || 0);
  }

  let openingBalanceSigned = 0;
  if (PersonModel) {
    const person = await PersonModel.findById(personId).select('openingBalance').session(session);
    const ob = person?.openingBalance;
    if (ob?.amount) openingBalanceSigned = ob.direction === openingBalancePositiveDirection ? ob.amount : -ob.amount;
  }

  return round2(openingBalanceSigned + txTotal - txPaid - priorPayments - priorPaymentDiscounts - priorReturns + priorPayouts + transferSign * (transferredIn - transferredOut) + priorLoans);
}

export default getPersonRemaining;