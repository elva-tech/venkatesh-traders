export const AGREEMENT_FEE_RUPEES = 1000;
export const AGREEMENT_FEE_PAISE = AGREEMENT_FEE_RUPEES * 100;

export function feePaiseFromRupees(feeRupees) {
  const amount = Number(feeRupees);
  if (!Number.isFinite(amount) || amount < 1) return 0;
  return Math.round(amount * 100);
}

export function sameInvestmentRequest(left, right) {
  return ['title', 'fund_amount', 'bank_account_id', 'nominee_id', 'pay_date', 'referral_code']
    .every((key) => left?.[key] === right?.[key]);
}

export function classifyRazorpayOrder(order, payments, expectedAmountPaise) {
  if (!order || !Number.isInteger(expectedAmountPaise) || expectedAmountPaise <= 0) return 'unknown';
  if (order.amount !== expectedAmountPaise || order.currency !== 'INR') return 'mismatch';
  const items = Array.isArray(payments) ? payments : null;
  if (!items) return 'unknown';
  const captured = items.some((payment) =>
    payment && payment.status === 'captured' && payment.captured === true && payment.amount === expectedAmountPaise
  );
  if (captured || order.status === 'paid' || Number(order.amount_paid) > 0) return 'paid';
  const pending = items.some((payment) =>
    payment && ['created', 'authorized', 'pending'].includes(payment.status)
  );
  if (pending) return 'pending';
  if (order.status === 'created' || order.status === 'attempted') return 'unpaid';
  return 'unknown';
}

export function isCapturedAgreementPayment(
  payment,
  expectedOrderId,
  expectedAmountPaise = AGREEMENT_FEE_PAISE,
) {
  return Boolean(
    payment &&
    payment.order_id === expectedOrderId &&
    Number.isInteger(expectedAmountPaise) &&
    expectedAmountPaise > 0 &&
    payment.amount === expectedAmountPaise &&
    payment.currency === 'INR' &&
    payment.status === 'captured' &&
    payment.captured === true
  );
}

export function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let result = 0;
  for (let index = 0; index < left.length; index += 1) {
    result |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return result === 0;
}

export async function hmacSha256Hex(secret, value) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
