import { LOAN_TYPE_FROM_CUSTOMER } from '../models/constants.js';

/**
 * Single home for the MongoDB expressions that turn CustomerLoan documents
 * into balance terms, so the four places that compute a customer's balance
 * (personBalance.service.js, personService.js getTotals + list,
 * reports.service.js) can never read the `type` field differently.
 *
 * Legacy documents (created before `type` existed) have NO `type` field at
 * all. `{ $eq: ['$type', 'from_customer'] }` is false for a missing field,
 * so every legacy record falls into the "given to the customer" bucket —
 * exactly what it always meant — with no migration needed.
 *
 * Sign convention (matches the rest of the customer formula, where the raw
 * figure is positive when the CUSTOMER owes the shop):
 *   to_customer   => + amount   (we handed them cash: they owe more)
 *   from_customer => - amount   (they paid us ahead: they owe less)
 */
const isFromCustomer = (ref) => ({ $eq: [ref, LOAN_TYPE_FROM_CUSTOMER] });

/** `$group` accumulators over the loan collection itself (used with `$match` on one person). */
export const LOANS_GIVEN_ACCUMULATOR = { $sum: { $cond: [isFromCustomer('$type'), 0, '$amount'] } };
export const ADVANCES_RECEIVED_ACCUMULATOR = { $sum: { $cond: [isFromCustomer('$type'), '$amount', 0] } };

/** Sums over an embedded array produced by `$lookup` (`arrayPath` like '$_loans'). */
export const loansGivenFromArray = (arrayPath) => ({
  $sum: { $map: { input: arrayPath, as: 'ln', in: { $cond: [isFromCustomer('$$ln.type'), 0, '$$ln.amount'] } } },
});
export const advancesReceivedFromArray = (arrayPath) => ({
  $sum: { $map: { input: arrayPath, as: 'ln', in: { $cond: [isFromCustomer('$$ln.type'), '$$ln.amount', 0] } } },
});
