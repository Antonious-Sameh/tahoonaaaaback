/**
 * Quantity helpers — items may be sold/bought/returned in fractions
 * (0.25, 0.5, 3.25 ...). Quantities are kept to at most QTY_DECIMALS decimal
 * places so binary floating-point drift (0.1 + 0.2 !== 0.3) can never
 * accumulate in stock or in "already returned" arithmetic.
 *
 * Integer quantities pass through every helper here unchanged, so
 * everything stored before fractional quantities existed behaves exactly as
 * it always did.
 */
export const QTY_DECIMALS = 3;
export const QTY_FACTOR = 10 ** QTY_DECIMALS;
/** Smallest sellable amount (0.001). Replaces the old integer `min: 1`. */
export const MIN_QTY = 1 / QTY_FACTOR;

/** Round to QTY_DECIMALS places (for arithmetic results: stock, remaining...). */
export const roundQty = (value) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value * QTY_FACTOR) / QTY_FACTOR : value;

/**
 * Parse a client-supplied quantity. Returns the number, or `null` when it is
 * not a finite positive number OR has more than QTY_DECIMALS decimals — the
 * caller rejects it with a 400 instead of us silently rounding what the user
 * typed to something else.
 */
export function parseQty(raw) {
  if (raw === '' || raw === null || raw === undefined || typeof raw === 'boolean') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const scaled = n * QTY_FACTOR;
  if (Math.abs(scaled - Math.round(scaled)) > 1e-6) return null;
  const q = roundQty(n);
  return q >= MIN_QTY ? q : null;
}

export default { QTY_DECIMALS, MIN_QTY, roundQty, parseQty };
