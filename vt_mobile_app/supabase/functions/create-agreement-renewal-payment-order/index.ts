import {
  AGREEMENT_FEE_RUPEES,
  classifyRazorpayOrder,
  createAdminClient,
  corsHeaders,
  feePaiseFromRupees,
  isCapturedAgreementPayment,
  jsonResponse,
  requireUser,
  razorpayAuthorization,
  razorpayKeyId,
  renewalCheckoutUrl,
} from '../_shared/razorpay.ts';

type Body = {
  request_key: string;
  investment_id: string;
  mode: 'same_amount' | 'increase';
  increment_amount?: number | null;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function inspectRenewalOrder(attempt: Record<string, any>) {
  const amount = feePaiseFromRupees(AGREEMENT_FEE_RUPEES);
  if (attempt.status !== 'created' || !attempt.razorpay_order_id) return { state: 'unknown' as const, paymentId: null as string | null };
  const orderResponse = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(attempt.razorpay_order_id)}`, {
    headers: { authorization: await razorpayAuthorization() },
  });
  if (!orderResponse.ok) return { state: 'unknown' as const, paymentId: null };
  const order = await orderResponse.json();
  const paymentsResponse = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(attempt.razorpay_order_id)}/payments`, {
    headers: { authorization: await razorpayAuthorization() },
  });
  if (!paymentsResponse.ok) return { state: 'unknown' as const, paymentId: null };
  const payments = await paymentsResponse.json();
  const items = Array.isArray(payments.items) ? payments.items : null;
  const captured = (items ?? []).find((payment: Record<string, unknown>) =>
    isCapturedAgreementPayment(payment, attempt.razorpay_order_id, amount));
  return {
    state: classifyRazorpayOrder(order, items, amount),
    paymentId: captured?.id ? String(captured.id) : null,
  };
}
function samePayload(saved: Record<string, unknown>, next: { investment_id: string; mode: string; increment_amount: number | null }) {
  const savedAmount = saved.increment_amount == null ? null : Number(saved.increment_amount);
  return saved.investment_id === next.investment_id && saved.mode === next.mode && savedAmount === next.increment_amount;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  try {
    const user = await requireUser(req);
    const body = await req.json() as Body;
    if (!uuid.test(body.request_key) || !uuid.test(body.investment_id)) return jsonResponse({ error: 'Invalid renewal request.' }, 400);
    if (!['same_amount','increase'].includes(body.mode)) return jsonResponse({ error: 'Select a valid renewal option.' }, 400);
    const increment = body.mode === 'increase' ? Number(body.increment_amount) : null;
    if (body.mode === 'increase' && (!Number.isFinite(increment) || (increment ?? 0) <= 0)) {
      return jsonResponse({ error: 'Enter a valid additional principal amount.' }, 400);
    }
    const payload = { investment_id: body.investment_id, mode: body.mode, increment_amount: increment };
    const admin = createAdminClient();
    const { data: investment, error: investmentError } = await admin.from('investments')
      .select('id, user_id, status').eq('id', body.investment_id).eq('user_id', user.id).maybeSingle();
    if (investmentError || !investment || investment.status !== 'Active') return jsonResponse({ error: 'This active agreement could not be found.' }, 404);
    const { data: pending, error: pendingError } = await admin.from('agreement_renewal_requests')
      .select('id').eq('investment_id', investment.id).eq('status', 'Pending').limit(1).maybeSingle();
    if (pendingError) throw new Error('Could not check for an existing renewal request.');
    if (pending) return jsonResponse({ error: 'A renewal request is already awaiting review for this agreement.' }, 409);

    const { data: sameKey, error: keyError } = await admin.from('agreement_renewal_payment_attempts')
      .select('*').eq('user_id', user.id).eq('request_key', body.request_key).maybeSingle();
    if (keyError) throw new Error('Could not check the previous renewal payment attempt.');
    if (sameKey && !samePayload(sameKey.request_payload as Record<string, unknown>, payload)) {
      return jsonResponse({ error: 'This payment key was already used for different renewal details.' }, 409);
    }

    let attempt = sameKey;
    if (!attempt) {
      const { data: open, error: openError } = await admin.from('agreement_renewal_payment_attempts')
        .select('*').eq('user_id', user.id).eq('investment_id', investment.id)
        .in('status',['creating','created']).order('created_at',{ascending:false}).limit(1).maybeSingle();
      if (openError) throw new Error('Could not check for a pending renewal payment.');
      if (open && !samePayload(open.request_payload as Record<string, unknown>, payload)) {
        if (open.status !== 'created' || !open.razorpay_order_id) {
          return jsonResponse({ error: 'A renewal payment with different details is already in progress. Resume it before starting another.' }, 409);
        }
        const inspected = await inspectRenewalOrder(open);
        if (inspected.state === 'paid' && inspected.paymentId) {
          const { data: renewalRequestId, error: completeError } = await admin.rpc('complete_agreement_renewal_payment', {
            p_attempt_id: open.id, p_payment_id: inspected.paymentId,
          });
          if (completeError || !renewalRequestId) {
            return jsonResponse({ payment_pending: true, message: 'The earlier renewal payment is verified and is being finalized. Do not pay again.' }, 202);
          }
          return jsonResponse({ already_paid: true, renewal_request_id: renewalRequestId });
        }
        if (inspected.state === 'paid' || inspected.state === 'pending') {
          return jsonResponse({ payment_pending: true, message: 'The earlier renewal payment is being confirmed. Do not pay again.' }, 202);
        }
        if (inspected.state === 'unknown') {
          return jsonResponse({ error: 'Could not safely check the earlier renewal payment. Retry shortly.' }, 503);
        }
        if (inspected.state !== 'unpaid') {
          return jsonResponse({ error: 'A renewal payment with different details is already in progress. Resume it before starting another.' }, 409);
        }
        const { data: released, error: releaseError } = await admin.from('agreement_renewal_payment_attempts').update({
          status: 'failed', failure_reason: 'superseded_unpaid_order', updated_at: new Date().toISOString(),
        }).eq('id', open.id).eq('status', 'created').eq('razorpay_order_id', open.razorpay_order_id).select('id').maybeSingle();
        if (releaseError || !released) {
          return jsonResponse({ error: 'Could not safely close the earlier unpaid renewal payment. Retry shortly.' }, 409);
        }
        attempt = null;
      } else {
        attempt = open;
      }
    }
    if (attempt?.status === 'paid' && attempt.renewal_request_id) return jsonResponse({ already_paid: true, renewal_request_id: attempt.renewal_request_id });
    if (attempt?.status === 'creating') return jsonResponse({ error: 'Renewal payment is being prepared. Wait a few seconds and retry once.' }, 409);
    if (attempt?.status === 'created' && attempt.razorpay_order_id) {
      const amount = feePaiseFromRupees(AGREEMENT_FEE_RUPEES);
      const orderResponse = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(attempt.razorpay_order_id)}`, {
        headers: { authorization: await razorpayAuthorization() },
      });
      if (!orderResponse.ok) return jsonResponse({ error: 'Could not safely check the saved renewal payment. Retry shortly.' },503);
      const savedOrder = await orderResponse.json();
      if (savedOrder.amount !== amount || savedOrder.currency !== 'INR') return jsonResponse({ error: 'Saved renewal payment amount does not match. Do not pay again; contact support.' },409);
      if (savedOrder.status === 'paid') {
        const paymentsResponse = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(attempt.razorpay_order_id)}/payments`, {
          headers: { authorization: await razorpayAuthorization() },
        });
        if (!paymentsResponse.ok) return jsonResponse({ payment_pending:true,message:'Payment is being confirmed. Do not pay again.' },202);
        const payments = await paymentsResponse.json();
        const captured = (Array.isArray(payments.items) ? payments.items : []).find((p: Record<string, unknown>) =>
          isCapturedAgreementPayment(p,attempt.razorpay_order_id,amount));
        if (!captured) return jsonResponse({ payment_pending:true,message:'Payment is being confirmed. Do not pay again.' },202);
        const {data: renewalRequestId,error: completeError} = await admin.rpc('complete_agreement_renewal_payment',{
          p_attempt_id:attempt.id,p_payment_id:String(captured.id),
        });
        if (completeError || !renewalRequestId) return jsonResponse({ payment_pending:true,message:'Payment was captured and the renewal request is being finalized. Do not pay again.' },202);
        return jsonResponse({ already_paid:true,renewal_request_id:renewalRequestId });
      }
      return jsonResponse({ attempt_id: attempt.id, order_id: attempt.razorpay_order_id,
        amount, currency: 'INR', key_id: await razorpayKeyId(),
        checkout_url: await renewalCheckoutUrl(attempt.id, attempt.razorpay_order_id) });
    }
    if (attempt?.status === 'failed') {
      const { data: claimed, error } = await admin.from('agreement_renewal_payment_attempts').update({
        status:'creating', failure_reason:null, razorpay_order_id:null, updated_at:new Date().toISOString(),
      }).eq('id',attempt.id).eq('status','failed').select('*').maybeSingle();
      if (error || !claimed) return jsonResponse({ error: 'This renewal payment is already being retried. Please wait.' }, 409);
      attempt = claimed;
    }
    if (!attempt) {
      const { data, error } = await admin.from('agreement_renewal_payment_attempts').insert({
        user_id:user.id, investment_id:investment.id, request_key:body.request_key,
        request_payload:payload, fee_amount:AGREEMENT_FEE_RUPEES, currency:'INR', status:'creating',
      }).select('*').single();
      if (error || !data) {
        const { data: concurrent } = await admin.from('agreement_renewal_payment_attempts')
          .select('*').eq('user_id',user.id).eq('investment_id',investment.id)
          .in('status',['creating','created']).limit(1).maybeSingle();
        if (concurrent?.status === 'created' && concurrent.razorpay_order_id &&
            samePayload(concurrent.request_payload as Record<string, unknown>, payload)) {
          return jsonResponse({ attempt_id:concurrent.id, order_id:concurrent.razorpay_order_id,
            amount:feePaiseFromRupees(AGREEMENT_FEE_RUPEES),currency:'INR',key_id:await razorpayKeyId(),
            checkout_url: await renewalCheckoutUrl(concurrent.id, concurrent.razorpay_order_id) });
        }
        return jsonResponse({ error: 'Another renewal payment is being prepared. Wait and retry once.' },409);
      }
      attempt = data;
    }

    const amount = feePaiseFromRupees(AGREEMENT_FEE_RUPEES);
    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method:'POST', headers:{ authorization:await razorpayAuthorization(), 'content-type':'application/json' },
      body:JSON.stringify({ amount, currency:'INR', receipt:attempt.id,
        notes:{ agreement_renewal_payment_attempt_id:attempt.id, user_id:user.id, investment_id:investment.id }, partial_payment:false }),
    });
    const order = await response.json().catch(() => null);
    if (!response.ok || !order?.id) {
      await admin.from('agreement_renewal_payment_attempts').update({ status:'failed', failure_reason:'razorpay_order_creation_failed', updated_at:new Date().toISOString() }).eq('id',attempt.id);
      return jsonResponse({ error:'Razorpay could not create the renewal payment order. Please try again.' },502);
    }
    const { error:saveError } = await admin.from('agreement_renewal_payment_attempts').update({ status:'created',razorpay_order_id:order.id,updated_at:new Date().toISOString() }).eq('id',attempt.id).eq('status','creating');
    if (saveError) return jsonResponse({ error:'The renewal payment order could not be safely recorded. Contact support before retrying.' },500);
    return jsonResponse({ attempt_id:attempt.id,order_id:order.id,amount,currency:'INR',key_id:await razorpayKeyId(),
      checkout_url: await renewalCheckoutUrl(attempt.id, order.id) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create renewal payment order.';
    return jsonResponse({ error:message },message.includes('Sign in') ? 401 : 400);
  }
});
