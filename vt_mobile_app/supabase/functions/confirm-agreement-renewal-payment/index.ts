import {
  AGREEMENT_FEE_RUPEES,
  createAdminClient,
  corsHeaders,
  feePaiseFromRupees,
  isCapturedAgreementPayment,
  jsonResponse,
  razorpayAuthorization,
  refundCapturedRenewalFee,
  requireUser,
} from '../_shared/razorpay.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  try {
    const user = await requireUser(req);
    const body = await req.json() as { attempt_id?: string };
    if (!body.attempt_id) return jsonResponse({ error: 'Renewal payment attempt is required.' }, 400);

    const admin = createAdminClient();
    const { data: attempt, error } = await admin
      .from('agreement_renewal_payment_attempts')
      .select('id,user_id,status,failure_reason,fee_amount,razorpay_order_id,renewal_request_id')
      .eq('id', body.attempt_id)
      .maybeSingle();
    if (error || !attempt || attempt.user_id !== user.id) {
      return jsonResponse({ error: 'Payment order does not match this account.' }, 403);
    }
    if (attempt.status === 'paid' && attempt.renewal_request_id) {
      return jsonResponse({ paid: true, renewal_request_id: attempt.renewal_request_id });
    }
    if (!attempt.razorpay_order_id) {
      return jsonResponse({ paid: false, message: 'Renewal payment has not started yet.' }, 409);
    }

    const amount = feePaiseFromRupees(attempt.fee_amount || AGREEMENT_FEE_RUPEES);
    const paymentsResponse = await fetch(
      `https://api.razorpay.com/v1/orders/${encodeURIComponent(attempt.razorpay_order_id)}/payments`,
      { headers: { authorization: await razorpayAuthorization() } },
    );
    if (!paymentsResponse.ok) {
      return jsonResponse({ paid: false, message: 'Payment is being confirmed. Do not pay again.' }, 202);
    }
    const payments = await paymentsResponse.json();
    const captured = (Array.isArray(payments.items) ? payments.items : []).find((payment: Record<string, unknown>) =>
      isCapturedAgreementPayment(payment, attempt.razorpay_order_id, amount));
    if (!captured) {
      return jsonResponse({ paid: false, message: 'Payment is not completed yet.' });
    }
    if (attempt.status === 'failed' && attempt.failure_reason === 'superseded_unpaid_order') {
      const refund = await refundCapturedRenewalFee(String(captured.id), attempt.id, amount);
      return jsonResponse({ paid: false, superseded: true, refund_id: refund.id,
        message: 'This renewal checkout was replaced by a newer request. The captured fee has been refunded.' });
    }

    const { data: requestId, error: completeError } = await admin.rpc('complete_agreement_renewal_payment', {
      p_attempt_id: attempt.id,
      p_payment_id: String(captured.id),
    });
    if (completeError || !requestId) {
      return jsonResponse({ paid: false, message: 'Payment was captured and the renewal is being finalized. Do not pay again.' }, 202);
    }
    return jsonResponse({ paid: true, renewal_request_id: requestId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Renewal payment could not be confirmed.';
    return jsonResponse({ error: message }, message.includes('Sign in') || message.includes('session') ? 401 : 400);
  }
});
