import {
  constantTimeEqual,
  createAdminClient,
  feePaiseFromRupees,
  hmacSha256Hex,
  isCapturedAgreementPayment,
  jsonResponse,
} from '../_shared/razorpay.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  const webhookSecret = Deno.env.get('RAZORPAY_WEBHOOK_SECRET');
  if (!webhookSecret) return jsonResponse({ error: 'Webhook is not configured.' }, 503);

  const rawBody = await req.text();
  const providedSignature = req.headers.get('x-razorpay-signature') ?? '';
  const expectedSignature = await hmacSha256Hex(webhookSecret, rawBody);
  if (!constantTimeEqual(expectedSignature, providedSignature.toLowerCase())) {
    return jsonResponse({ error: 'Invalid webhook signature.' }, 401);
  }

  try {
    const event = JSON.parse(rawBody);
    if (event.event !== 'payment.captured') return jsonResponse({ received: true, ignored: true });

    const payment = event.payload?.payment?.entity;
    if (!payment?.id || !payment?.order_id) {
      return jsonResponse({ error: 'Captured payment details are incomplete.' }, 400);
    }
    const admin = createAdminClient();
    const { data: attempt, error } = await admin.from('investment_payment_attempts')
      .select('id, fee_amount').eq('razorpay_order_id', payment.order_id).maybeSingle();
    if (error || !attempt) {
      // Non-2xx tells Razorpay to retry after a transient ordering problem.
      return jsonResponse({ error: 'No matching payment attempt was found yet.' }, 404);
    }

    const attemptFeePaise = feePaiseFromRupees(attempt.fee_amount);
    if (attemptFeePaise === 0 || !isCapturedAgreementPayment(payment, payment.order_id, attemptFeePaise)) {
      return jsonResponse({ error: 'Captured payment does not match the saved payment attempt.' }, 400);
    }

    const { data: investmentId, error: completeError } = await admin.rpc('complete_investment_payment', {
      p_attempt_id: attempt.id,
      p_payment_id: payment.id,
    });
    if (completeError || !investmentId) {
      console.error('Webhook investment completion failed:', completeError?.message);
      return jsonResponse({ error: 'Payment confirmation could not be committed yet.' }, 500);
    }

    return jsonResponse({ received: true, investment_id: investmentId });
  } catch (error) {
    console.error('Razorpay webhook processing failed:', error instanceof Error ? error.message : 'unknown');
    return jsonResponse({ error: 'Webhook payload could not be processed.' }, 400);
  }
});
