import {
  feePaiseFromRupees,
  constantTimeEqual,
  createAdminClient,
  corsHeaders,
  getRazorpayCredentials,
  hmacSha256Hex,
  isCapturedAgreementPayment,
  jsonResponse,
  razorpayAuthorization,
  refundCapturedInvestmentFee,
  requireUser,
} from '../_shared/razorpay.ts';

type VerifyBody = {
  attempt_id: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const user = await requireUser(req);
    const body = await req.json() as VerifyBody;
    if (!body.attempt_id || !body.razorpay_order_id || !body.razorpay_payment_id || !body.razorpay_signature) {
      return jsonResponse({ error: 'Payment verification details are incomplete.' }, 400);
    }

    const admin = createAdminClient();
    const { data: attempt, error } = await admin.from('investment_payment_attempts')
      .select('id, user_id, status, failure_reason, fee_amount, razorpay_order_id, razorpay_payment_id, investment_id')
      .eq('id', body.attempt_id).maybeSingle();
    if (error || !attempt || attempt.user_id !== user.id || attempt.razorpay_order_id !== body.razorpay_order_id) {
      return jsonResponse({ error: 'Payment order does not match this account.' }, 403);
    }
    if (attempt.status === 'paid' && attempt.investment_id && attempt.razorpay_payment_id === body.razorpay_payment_id) {
      return jsonResponse({ paid: true, investment_id: attempt.investment_id, duplicate_callback: true });
    }

    const attemptFeePaise = feePaiseFromRupees(attempt.fee_amount);
    if (attemptFeePaise === 0) {
      return jsonResponse({ error: 'The saved payment attempt has an invalid fee. Contact the administrator.' }, 409);
    }

    const credentials = await getRazorpayCredentials();
    const expectedSignature = await hmacSha256Hex(
      credentials.keySecret,
      `${body.razorpay_order_id}|${body.razorpay_payment_id}`,
    );
    if (!constantTimeEqual(expectedSignature, body.razorpay_signature.toLowerCase())) {
      return jsonResponse({ error: 'Payment signature verification failed.' }, 400);
    }

    const paymentResponse = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(body.razorpay_payment_id)}`,
      { headers: { authorization: await razorpayAuthorization() } },
    );
    const payment = await paymentResponse.json();
    if (!paymentResponse.ok || payment.order_id !== body.razorpay_order_id ||
        payment.amount !== attemptFeePaise || payment.currency !== 'INR') {
      return jsonResponse({ error: 'The Razorpay payment details do not match this fee.' }, 400);
    }
    if (!isCapturedAgreementPayment(payment, body.razorpay_order_id, attemptFeePaise)) {
      return jsonResponse({ paid: false, pending_capture: true,
        message: 'Payment is being confirmed. Your investment request will appear after confirmation.' }, 202);
    }

    if (attempt.status === 'failed' && attempt.failure_reason === 'superseded_unpaid_order') {
      const refund = await refundCapturedInvestmentFee(body.razorpay_payment_id, attempt.id, attemptFeePaise, 'superseded_unpaid_order');
      return jsonResponse({ paid: false, superseded: true, refund_id: refund.id,
        message: 'This checkout was replaced by a newer request. The captured fee has been refunded; no investment was created.' });
    }

    const { data: investmentId, error: completeError } = await admin.rpc('complete_investment_payment', {
      p_attempt_id: attempt.id,
      p_payment_id: body.razorpay_payment_id,
    });
    if (completeError || !investmentId) {
      if (completeError?.message.includes('DUPLICATE_INVESTMENT_TITLE')) {
        await admin.from('investment_payment_attempts').update({
          status: 'failed', failure_reason: 'duplicate_title_payment_refund_pending', updated_at: new Date().toISOString(),
        }).eq('id', attempt.id).in('status', ['creating', 'created']);
        try {
          const refund = await refundCapturedInvestmentFee(body.razorpay_payment_id, attempt.id, attemptFeePaise, 'duplicate_title_payment');
          return jsonResponse({ paid: false, duplicate_request: true, refund_id: refund.id,
            message: 'Another investment already uses this title. No duplicate investment was created; the duplicate agreement fee has been refunded.' });
        } catch (refundError) {
          console.error('Duplicate-title payment refund pending:', refundError instanceof Error ? refundError.message : 'unknown');
          return jsonResponse({ paid: false, duplicate_request: true, refund_pending: true,
            message: 'No duplicate investment was created. The fee refund is being retried automatically.' }, 202);
        }
      }
      console.error('complete_investment_payment failed:', completeError?.message);
      return jsonResponse({ error: 'Payment is verified but the investment request is still processing. It will be reconciled automatically.' }, 202);
    }

    return jsonResponse({ paid: true, investment_id: investmentId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Payment could not be verified.';
    const status = message.includes('Sign in') || message.includes('session') ? 401 : 400;
    return jsonResponse({ error: message }, status);
  }
});
