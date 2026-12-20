import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AGREEMENT_FEE_PAISE,
  AGREEMENT_FEE_RUPEES,
  classifyRazorpayOrder,
  constantTimeEqual,
  feePaiseFromRupees,
  hmacSha256Hex,
  isCapturedAgreementPayment,
  sameInvestmentRequest,
} from '../supabase/functions/_shared/payment-core.mjs';

test('new agreement fees are ₹1,000 and converted to paise for Razorpay', () => {
  assert.equal(AGREEMENT_FEE_RUPEES, 1000);
  assert.equal(AGREEMENT_FEE_PAISE, 100000);
  assert.equal(feePaiseFromRupees(1000), 100000);
  assert.equal(feePaiseFromRupees(1), 100);
  assert.equal(feePaiseFromRupees(0), 0);
});

test('payment acceptance requires the matching order, exact fee, INR and captured status', () => {
  const captured = {
    order_id: 'order_123',
    amount: 100000,
    currency: 'INR',
    status: 'captured',
    captured: true,
  };
  assert.equal(isCapturedAgreementPayment(captured, 'order_123'), true);
  assert.equal(isCapturedAgreementPayment({ ...captured, amount: 100001 }, 'order_123'), false);
  assert.equal(isCapturedAgreementPayment({ ...captured, order_id: 'order_other' }, 'order_123'), false);
  assert.equal(isCapturedAgreementPayment({ ...captured, currency: 'USD' }, 'order_123'), false);
  assert.equal(isCapturedAgreementPayment({ ...captured, status: 'authorized', captured: false }, 'order_123'), false);
  const capturedLegacyOneRupee = { ...captured, amount: 100 };
  assert.equal(isCapturedAgreementPayment(capturedLegacyOneRupee, 'order_123', 100), true);
  assert.equal(isCapturedAgreementPayment(capturedLegacyOneRupee, 'order_123'), false);
});

test('an attempted unpaid order can be replaced, while captured or in-flight payments cannot', () => {
  const order = { amount: 100000, currency: 'INR', status: 'attempted', amount_paid: 0 };
  assert.equal(classifyRazorpayOrder({ ...order, status: 'created' }, [], 100000), 'unpaid');
  assert.equal(classifyRazorpayOrder(order, [{ status: 'failed', amount: 100000 }], 100000), 'unpaid');
  assert.equal(classifyRazorpayOrder(order, [{ status: 'authorized', amount: 100000 }], 100000), 'pending');
  assert.equal(classifyRazorpayOrder(
    { ...order, status: 'paid', amount_paid: 100000 },
    [{ status: 'captured', captured: true, amount: 100000 }],
    100000,
  ), 'paid');
  assert.equal(classifyRazorpayOrder({ ...order, amount: 100 }, [], 100000), 'mismatch');
});

test('request retries match only when every investment field is identical', () => {
  const original = {
    title: 'Investment 1',
    fund_amount: 100000,
    bank_account_id: 'bank-a',
    nominee_id: 'nominee-a',
    pay_date: '2026-12-05',
    referral_code: null,
  };
  assert.equal(sameInvestmentRequest(original, { ...original }), true);
  assert.equal(sameInvestmentRequest(original, { ...original, fund_amount: 200000 }), false);
  assert.equal(sameInvestmentRequest(original, { ...original, nominee_id: 'nominee-b' }), false);
});

test('signature verification uses HMAC-SHA256 and rejects a changed signature', async () => {
  const signature = await hmacSha256Hex('test-secret', 'order_123|pay_456');
  assert.equal(signature, '3d11ef56573a9e31769e78a41f41a18d4af118e57d57888eef2f0dda4a479357');
  assert.equal(constantTimeEqual(signature, signature), true);
  assert.equal(constantTimeEqual(signature, `${signature.slice(0, -1)}0`), false);
  assert.equal(constantTimeEqual(signature, 'short'), false);
});
