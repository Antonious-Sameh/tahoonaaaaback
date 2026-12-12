import mongoose from 'mongoose';
import { moneyField } from './shared/money.js';
import { LOAN_TYPES, LOAN_TYPE_TO_CUSTOMER } from './constants.js';

const { Schema, model, models } = mongoose;

/**
 * Cash handed to a customer as a loan/advance — unconditionally (unlike
 * CustomerCreditPayout, which only pays down an EXISTING creditOwed
 * balance), and regardless of whatever the customer currently owes or is
 * owed. A loan is a real cashbox outflow (see customerLoan.service.js) that
 * simply increases what the customer owes — the shop's own money leaving
 * the register for the customer's benefit, not a sale and not a
 * settlement. Deliberately its own collection/model, not a repurposed
 * CustomerCreditPayout: the two are financially similar (both move cash
 * out to a customer and both push the balance the same direction), but a
 * "دفع مستحق" (paying back money the shop already owed them) and a "سلفة"
 * (handing them a fresh advance) are different real-world events to the
 * shop owner and must stay distinguishable in the record, not merged.
 *
 * `type` (added later — "سلفة العميل" now has two directions in this ONE
 * collection rather than a second, parallel system):
 *  - 'to_customer'   (سلفة للعميل): the shop hands cash to the customer —
 *    everything described above; cashbox OUT, balance goes UP.
 *  - 'from_customer' (سلفة من العميل): the customer pays the shop in
 *    advance — cashbox IN, balance goes DOWN, and past zero it becomes a
 *    credit the shop owes them (`creditOwed`, same as any other source of
 *    credit). Never a Sale, never a CustomerPayment (unlike a payment it is
 *    NOT capped at what the customer currently owes — that is the point).
 * Documents written before this field existed have no `type` at all; they
 * are NEVER migrated — every reader treats "missing" as 'to_customer' (see
 * services/loanAggregation.js), which is exactly what they always were. The
 * schema `default` only applies to newly created documents.
 *
 * `balanceAfter` is a SNAPSHOT of the customer's SIGNED balance right after
 * this record (positive = the customer owes the shop, negative = the shop
 * owes the customer) — same snapshot philosophy as CustomerPayment/
 * CustomerCreditPayout/CustomerDebtTransfer, except that it must be allowed
 * to go negative now (a from_customer advance larger than the debt).
 */
const customerLoanSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    type: { type: String, enum: LOAN_TYPES, default: LOAN_TYPE_TO_CUSTOMER },
    amount: moneyField({ required: true, min: 0.01 }),
    // Signed (see above) — the base moneyField's `min: 0` would reject a credit balance.
    balanceAfter: moneyField({ required: true, min: -1e12 }),
    note: { type: String, default: '', trim: true, maxlength: 500 },
    date: { type: Date, required: true, default: Date.now },
    // `default: undefined` (NOT null): with a sparse UNIQUE index a stored null is still
    // indexed, so a second record created without a key would collide with the first.
    idempotencyKey: { type: String, default: undefined, trim: true, maxlength: 200 },
  },
  { timestamps: true },
);

customerLoanSchema.index({ customerId: 1, date: -1 });
customerLoanSchema.index({ date: -1 });
customerLoanSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

export default models.CustomerLoan || model('CustomerLoan', customerLoanSchema);
