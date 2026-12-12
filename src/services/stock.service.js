import Product from '../models/Product.js';
import { QTY_DECIMALS, roundQty } from '../models/shared/quantity.js';

/**
 * Atomic, drift-free stock changes (decimal-quantity safe).
 *
 * A plain `$inc` of a fraction accumulates binary float error (5.3 - 4 =
 * 1.2999999999999998), which would eventually make an exact `$gte` guard
 * reject a perfectly valid sale. Instead the new value is computed and
 * rounded to QTY_DECIMALS on the server inside ONE atomic update
 * (aggregation-pipeline update, same technique purchase.service.js already
 * uses). For integer stock/quantities the result is identical to `$inc`.
 */
const roundedAdd = (delta) => ({
  $round: [{ $add: ['$quantity', delta] }, QTY_DECIMALS],
});

/** Guarded decrement: matches only if stock >= qty at WRITE time. Returns the update result. */
export function decrementStock(productId, qty, session) {
  const q = roundQty(qty);
  return Product.updateOne(
    { _id: productId, $expr: { $gte: [{ $round: ['$quantity', QTY_DECIMALS] }, q] } },
    [{ $set: { quantity: roundedAdd(-q) } }],
    { session },
  );
}

/** Unconditional increment (returns / goods received). */
export function incrementStock(productId, qty, session) {
  const q = roundQty(qty);
  return Product.updateOne({ _id: productId }, [{ $set: { quantity: roundedAdd(q) } }], { session });
}
