import {
  constantTimeEqual,
  createAdminClient,
  feePaiseFromRupees,
  getRazorpayCredentials,
  hmacSha256Hex,
  isCapturedAgreementPayment,
  jsonResponse,
  refundCapturedInvestmentFee,
  refundCapturedRenewalFee,
} from '../_shared/razorpay.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  let credentials: Awaited<ReturnType<typeof getRazorpayCredentials>>;
  try {
    credentials = await getRazorpayCredentials();
  } catch {
    return jsonResponse({ error: 'Webhook is not configured.' }, 503);
  }
  const webhookSecret = credentials.webhookSecret;
  if (!webhookSecret) return jsonResponse({ error: 'Webhook signing secret is not configured.' }, 503);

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
    const { data: renewalAttempt, error: renewalLookupError } = await admin.from('agreement_renewal_payment_attempts')
      .select('id,status,failure_reason,fee_amount,razorpay_payment_id').eq('razorpay_order_id', payment.order_id).maybeSingle();
    if (renewalLookupError) return jsonResponse({ error: 'Could not check renewal payment attempt.' }, 500);
    if (renewalAttempt) {
      const renewalFee = feePaiseFromRupees(renewalAttempt.fee_amount);
      if (renewalFee === 0 || !isCapturedAgreementPayment(payment, payment.order_id, renewalFee)) {
        return jsonResponse({ error: 'Captured payment does not match the saved renewal attempt.' }, 400);
      }
      if (renewalAttempt.status === 'failed' && renewalAttempt.failure_reason === 'superseded_unpaid_order') {
        try {
          const refund = await refundCapturedRenewalFee(payment.id, renewalAttempt.id, renewalFee);
          return jsonResponse({ received: true, superseded: true, refund_id: refund.id, no_renewal_created: true });
        } catch {
          return jsonResponse({ error: 'Replaced renewal payment was not applied; refund is pending and will be retried.' }, 500);
        }
      }
      if (renewalAttempt.status === 'failed' && renewalAttempt.failure_reason === 'pending_renewal_conflict' && renewalAttempt.razorpay_payment_id === payment.id) {
        try {
          const refund = await refundCapturedRenewalFee(payment.id, renewalAttempt.id, renewalFee);
          return jsonResponse({ received:true,duplicate_request:true,refund_id:refund.id,no_duplicate_created:true });
        } catch {
          return jsonResponse({ error:'No duplicate renewal was created; captured fee refund is still pending.' },500);
        }
      }
      const { data: renewalRequestId, error: renewalError } = await admin.rpc('complete_agreement_renewal_payment', {
        p_attempt_id: renewalAttempt.id,
        p_payment_id: payment.id,
      });
      if (renewalError?.message.includes('PENDING_RENEWAL_EXISTS')) {
        try {
          const refund = await refundCapturedRenewalFee(payment.id, renewalAttempt.id, renewalFee);
          await admin.from('agreement_renewal_payment_attempts').update({
            status: 'failed', failure_reason: 'pending_renewal_conflict', razorpay_payment_id: payment.id, updated_at: new Date().toISOString(),
          }).eq('id', renewalAttempt.id);
          return jsonResponse({ received: true, duplicate_request: true, refund_id: refund.id, no_duplicate_created: true });
        } catch {
          return jsonResponse({ error: 'No duplicate renewal was created; captured fee refund is pending.' }, 500);
        }
      }
      if (renewalError || !renewalRequestId) {
        console.error('Webhook renewal completion failed:', renewalError?.message);
        return jsonResponse({ error: 'Renewal payment confirmation could not be committed yet.' }, 500);
      }
      return jsonResponse({ received: true, renewal_request_id: renewalRequestId });
    }
    const { data: attempt, error } = await admin.from('investment_payment_attempts')
      .select('id, status, failure_reason, fee_amount').eq('razorpay_order_id', payment.order_id).maybeSingle();
    if (error || !attempt) {
      // Non-2xx tells Razorpay to retry after a transient ordering problem.
      return jsonResponse({ error: 'No matching payment attempt was found yet.' }, 404);
    }

    const attemptFeePaise = feePaiseFromRupees(attempt.fee_amount);
    if (attemptFeePaise === 0 || !isCapturedAgreementPayment(payment, payment.order_id, attemptFeePaise)) {
      return jsonResponse({ error: 'Captured payment does not match the saved payment attempt.' }, 400);
    }

    if (attempt.status === 'failed' && attempt.failure_reason === 'superseded_unpaid_order') {
      try {
        const refund = await refundCapturedInvestmentFee(payment.id, attempt.id, attemptFeePaise, 'superseded_unpaid_order');
        return jsonResponse({ received: true, superseded: true, refund_id: refund.id, no_investment_created: true });
      } catch (refundError) {
        console.error('Superseded payment refund pending:', refundError instanceof Error ? refundError.message : 'unknown');
        return jsonResponse({ error: 'Replaced-order payment was not applied; refund is pending and will be retried.' }, 500);
      }
    }
    if (attempt.status === 'failed' && attempt.failure_reason === 'duplicate_title_payment_refund_pending') {
      try {
        const refund = await refundCapturedInvestmentFee(payment.id, attempt.id, attemptFeePaise, 'duplicate_title_payment');
        return jsonResponse({ received: true, duplicate_request: true, refund_id: refund.id, no_investment_created: true });
      } catch (refundError) {
        console.error('Duplicate-title payment refund pending:', refundError instanceof Error ? refundError.message : 'unknown');
        return jsonResponse({ error: 'Duplicate-title payment was not applied; refund is pending and will be retried.' }, 500);
      }
    }

    const { data: investmentId, error: completeError } = await admin.rpc('complete_investment_payment', {
      p_attempt_id: attempt.id,
      p_payment_id: payment.id,
    });
    if (completeError || !investmentId) {
      if (completeError?.message.includes('DUPLICATE_INVESTMENT_TITLE')) {
        await admin.from('investment_payment_attempts').update({
          status: 'failed', failure_reason: 'duplicate_title_payment_refund_pending', updated_at: new Date().toISOString(),
        }).eq('id', attempt.id).in('status', ['creating', 'created']);
        try {
          const refund = await refundCapturedInvestmentFee(payment.id, attempt.id, attemptFeePaise, 'duplicate_title_payment');
          return jsonResponse({ received: true, duplicate_request: true, refund_id: refund.id, no_investment_created: true });
        } catch (refundError) {
          console.error('Duplicate-title payment refund pending:', refundError instanceof Error ? refundError.message : 'unknown');
          return jsonResponse({ error: 'Duplicate-title payment was not applied; refund is pending and will be retried.' }, 500);
        }
      }
      console.error('Webhook investment completion failed:', completeError?.message);
      return jsonResponse({ error: 'Payment confirmation could not be committed yet.' }, 500);
    }

    return jsonResponse({ received: true, investment_id: investmentId });
  } catch (error) {
    console.error('Razorpay webhook processing failed:', error instanceof Error ? error.message : 'unknown');
    return jsonResponse({ error: 'Webhook payload could not be processed.' }, 400);
  }
});
