// Centralized enums so a valid value only has to be spelled correctly once,
// and later phases (services/controllers/validation) import the same list
// instead of re-typing magic strings.

export const PAYMENT_METHODS = ['cash', 'credit'];

export const CASHBOX_TX_TYPES = ['in', 'out'];

// 'customer_payment' covers cash a customer settles later against their
// running balance — a real cashbox inflow, same as 'sale'/'purchase', but
// recorded as its own type since it isn't tied to any single invoice (see
// CustomerPayment.js). 'supplier_payment' is the mirror image — cash WE pay
// out to a supplier later against our running balance (see SupplierPayment.js).
export const CASHBOX_REF_TYPES = ['sale', 'purchase', 'expense', 'manual', 'customer_payment', 'supplier_payment', 'customer_credit_payout', 'supplier_credit_receipt', 'customer_loan'];

// Human-readable activity feed types — matches the current frontend's
// `state.activity` exactly. Not to be confused with the future, more
// detailed `AuditLog` (Phase: Audit Log), which will record actor/device
// and before/after values for security review; this one stays a light,
// user-facing feed.
export const ACTIVITY_TYPES = ['product', 'customer', 'supplier', 'sale', 'purchase', 'expense', 'cash', 'settings'];

// Direction of a CustomerLoan record (the "سلفة العميل" section). A missing
// `type` on a stored document (every record created before this field
// existed) is ALWAYS read as LOAN_TYPE_TO_CUSTOMER — never migrated, never
// rewritten — see CustomerLoan.js and services/loanAggregation.js.
//  - 'to_customer'   (سلفة للعميل):  the shop hands cash to the customer;
//                    cashbox OUT, increases what the customer owes.
//  - 'from_customer' (سلفة من العميل): the customer pays the shop in
//                    advance; cashbox IN, decreases what the customer owes
//                    (and past zero becomes a credit the shop owes them).
export const LOAN_TYPE_TO_CUSTOMER = 'to_customer';
export const LOAN_TYPE_FROM_CUSTOMER = 'from_customer';
export const LOAN_TYPES = [LOAN_TYPE_TO_CUSTOMER, LOAN_TYPE_FROM_CUSTOMER];
