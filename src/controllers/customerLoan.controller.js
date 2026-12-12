import { asyncHandler } from '../middleware/asyncHandler.js';
import * as customerLoanService from '../services/customerLoan.service.js';

export const list = asyncHandler(async (req, res) => {
  const { customerId, page, limit } = req.validatedQuery;
  const result = await customerLoanService.listCustomerLoans({ customerId, page, limit });
  res.json({ success: true, data: result.items, pagination: result.pagination });
});

export const create = asyncHandler(async (req, res) => {
  const { customerId, amount, note, idempotencyKey, type } = req.body;
  const loan = await customerLoanService.createCustomerLoan({ customerId, amount, note, idempotencyKey, type });
  res.status(201).json({ success: true, data: loan });
});

export const remove = asyncHandler(async (req, res) => {
  await customerLoanService.deleteCustomerLoan(req.params.id);
  res.json({ success: true });
});
