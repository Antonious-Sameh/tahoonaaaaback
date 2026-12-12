import Customer from '../models/Customer.js';
import Sale from '../models/Sale.js';
import SalesReturn from '../models/SalesReturn.js';
import CustomerPayment from '../models/CustomerPayment.js';
import CustomerCreditPayout from '../models/CustomerCreditPayout.js';
import CustomerDebtTransfer from '../models/CustomerDebtTransfer.js';
import CustomerLoan from '../models/CustomerLoan.js';
import { round2 } from '../models/shared/money.js';
import { LOAN_TYPE_FROM_CUSTOMER } from '../models/constants.js';

/**
 * READ-ONLY. Answers one question for deleteCustomerLoan: "if this loan/
 * advance disappeared, would any LATER balance-constrained operation of the
 * same customer have been invalid when it was made?"
 *
 * Why replay instead of a one-line "balance would go negative" test: a
 * negative balance is perfectly legitimate now (an advance larger than the
 * debt IS a credit), so the sign of the final balance says nothing about
 * whether deleting a record breaks something. What can break is a later
 * operation that was validated against a balance which included this
 * record — exactly these, with the same rules the creating services use:
 *   - CustomerPayment:       amount + discount <= balance            (customerPayment.service.js)
 *   - CustomerCreditPayout:  amount <= credit owed (= -balance)      (customerCreditPayout.service.js)
 *   - DebtTransfer OUT:      0 < amount <= balance                   (customerDebtTransfer.service.js)
 *   - DebtTransfer IN:       balance >= 0 (no credit at destination) (same file)
 * Sales, returns and loans/advances are unconditional w.r.t. the balance
 * (a loan's own constraint is the cashbox, checked separately).
 *
 * The customer's events are replayed in creation order (`createdAt` — the
 * order the validations actually ran in, NOT the editable business `date`),
 * twice: with the record and without it. A deletion is a conflict only for
 * violations that appear WITHOUT the record and not WITH it, so anything
 * already inconsistent in old data never blocks an unrelated deletion.
 *
 * All reads use the caller's `session`, i.e. the same snapshot the delete
 * itself runs in — nothing here is read before the transaction starts.
 */
export async function findDeletionConflicts({ customerId, excludeLoanId, session }) {
  const cid = String(customerId);
  const [customer, sales, returns, payments, payouts, loans, transfers] = await Promise.all([
    Customer.findById(customerId).select('openingBalance').session(session),
    Sale.find({ customerId }).select('total paid createdAt').session(session).lean(),
    SalesReturn.find({ customerId }).select('totalReturnAmount createdAt').session(session).lean(),
    CustomerPayment.find({ customerId }).select('amount discount createdAt').session(session).lean(),
    CustomerCreditPayout.find({ customerId }).select('amount createdAt').session(session).lean(),
    CustomerLoan.find({ customerId }).select('amount type createdAt').session(session).lean(),
    CustomerDebtTransfer.find({ $or: [{ fromCustomerId: customerId }, { toCustomerId: customerId }] })
      .select('amount fromCustomerId toCustomerId createdAt').session(session).lean(),
  ]);

  const ob = customer?.openingBalance;
  const start = ob?.amount ? (ob.direction === 'they_owe_us' ? ob.amount : -ob.amount) : 0;

  const events = [];
  const push = (kind, doc, delta, check) => events.push({ kind, id: String(doc._id), at: new Date(doc.createdAt).getTime(), delta, check });
  for (const d of sales) push('sale', d, (d.total || 0) - (d.paid || 0));
  for (const d of returns) push('return', d, -(d.totalReturnAmount || 0));
  for (const d of payments) {
    const settled = round2((d.amount || 0) + (d.discount || 0));
    push('payment', d, -settled, (raw) => settled <= raw);
  }
  for (const d of payouts) push('payout', d, d.amount, (raw) => raw < 0 && d.amount <= round2(-raw));
  for (const d of loans) push('loan', d, d.type === LOAN_TYPE_FROM_CUSTOMER ? -d.amount : d.amount);
  for (const d of transfers) {
    if (String(d.fromCustomerId) === cid) push('transfer_out', d, -d.amount, (raw) => raw > 0 && d.amount <= raw);
    if (String(d.toCustomerId) === cid) push('transfer_in', d, d.amount, (raw) => raw >= 0);
  }
  events.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const run = (skipId) => {
    const bad = new Set();
    let raw = round2(start);
    for (const e of events) {
      if (skipId && e.kind === 'loan' && e.id === skipId) continue;
      if (e.check && !e.check(raw)) bad.add(`${e.kind}:${e.id}`);
      raw = round2(raw + e.delta);
    }
    return bad;
  };

  const withRecord = run(null);
  const withoutRecord = run(String(excludeLoanId));
  return [...withoutRecord].filter((k) => !withRecord.has(k)).map((k) => {
    const [kind, id] = k.split(':');
    return { kind, id };
  });
}

export default findDeletionConflicts;
