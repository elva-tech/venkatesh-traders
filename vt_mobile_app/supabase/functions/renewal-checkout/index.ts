import {
  AGREEMENT_FEE_RUPEES,
  constantTimeEqual,
  corsHeaders,
  createAdminClient,
  feePaiseFromRupees,
  getRazorpayCredentials,
  hmacSha256Hex,
  isCapturedAgreementPayment,
  jsonResponse,
  razorpayAuthorization,
  razorpayKeyId,
  renewalCheckoutToken,
} from '../_shared/razorpay.ts';

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { ...corsHeaders(), 'content-type': 'text/html; charset=utf-8' },
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadAttempt(attemptId: string) {
  const admin = createAdminClient();
  const { data: attempt, error } = await admin
    .from('agreement_renewal_payment_attempts')
    .select('id,user_id,status,fee_amount,razorpay_order_id,razorpay_payment_id,renewal_request_id')
    .eq('id', attemptId)
    .maybeSingle();
  if (error || !attempt) return { admin, attempt: null };
  return { admin, attempt };
}

async function tokenMatches(attemptId: string, orderId: string, token: string): Promise<boolean> {
  const expected = await renewalCheckoutToken(attemptId, orderId);
  return constantTimeEqual(expected, token.toLowerCase());
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() });

  if (req.method === 'POST') {
    try {
      const body = await req.json() as {
        attempt_id?: string;
        token?: string;
        razorpay_order_id?: string;
        razorpay_payment_id?: string;
        razorpay_signature?: string;
      };
      if (!body.attempt_id || !body.token || !body.razorpay_order_id || !body.razorpay_payment_id || !body.razorpay_signature) {
        return jsonResponse({ error: 'Payment verification details are incomplete.' }, 400);
      }
      const { admin, attempt } = await loadAttempt(body.attempt_id);
      if (!attempt?.razorpay_order_id || attempt.razorpay_order_id !== body.razorpay_order_id) {
        return jsonResponse({ error: 'Payment order does not match this renewal.' }, 403);
      }
      if (!(await tokenMatches(attempt.id, attempt.razorpay_order_id, body.token))) {
        return jsonResponse({ error: 'This renewal payment link is invalid.' }, 403);
      }
      if (attempt.status === 'paid' && attempt.renewal_request_id) {
        return jsonResponse({ paid: true, renewal_request_id: attempt.renewal_request_id });
      }
      const amount = feePaiseFromRupees(attempt.fee_amount);
      if (amount !== feePaiseFromRupees(AGREEMENT_FEE_RUPEES)) {
        return jsonResponse({ error: 'Saved renewal fee is invalid.' }, 409);
      }
      const credentials = await getRazorpayCredentials();
      const signature = await hmacSha256Hex(credentials.keySecret, `${body.razorpay_order_id}|${body.razorpay_payment_id}`);
      if (!constantTimeEqual(signature, body.razorpay_signature.toLowerCase())) {
        return jsonResponse({ error: 'Payment signature verification failed.' }, 400);
      }
      const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(body.razorpay_payment_id)}`, {
        headers: { authorization: await razorpayAuthorization() },
      });
      const payment = await response.json().catch(() => null);
      if (!response.ok || payment?.order_id !== body.razorpay_order_id || payment?.amount !== amount || payment?.currency !== 'INR') {
        return jsonResponse({ error: 'Razorpay payment details do not match this renewal fee.' }, 400);
      }
      if (!isCapturedAgreementPayment(payment, body.razorpay_order_id, amount)) {
        return jsonResponse({ paid: false, message: 'Payment is being confirmed. Return to the app shortly.' }, 202);
      }
      const { data: requestId, error: completeError } = await admin.rpc('complete_agreement_renewal_payment', {
        p_attempt_id: attempt.id,
        p_payment_id: body.razorpay_payment_id,
      });
      if (completeError || !requestId) {
        return jsonResponse({ paid: false, message: 'Payment is verified and the renewal is being finalized. Return to the app shortly.' }, 202);
      }
      return jsonResponse({ paid: true, renewal_request_id: requestId });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Renewal payment could not be verified.';
      return jsonResponse({ error: message }, 400);
    }
  }

  if (req.method !== 'GET') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const url = new URL(req.url);
    const attemptId = url.searchParams.get('attempt_id') ?? '';
    const token = (url.searchParams.get('token') ?? '').toLowerCase();
    if (!attemptId || !token) {
      return htmlResponse('<p>This renewal payment link is incomplete.</p>', 400);
    }

    const { attempt } = await loadAttempt(attemptId);
    if (!attempt?.razorpay_order_id) {
      return htmlResponse('<p>This renewal payment could not be found.</p>', 404);
    }
    if (!(await tokenMatches(attempt.id, attempt.razorpay_order_id, token))) {
      return htmlResponse('<p>This renewal payment link is invalid.</p>', 403);
    }
    if (attempt.status === 'paid' && attempt.renewal_request_id) {
      return htmlResponse('<p>This agreement renewal fee is already paid. Return to the Venkatesh Traders app.</p>');
    }
    if (attempt.status !== 'created') {
      return htmlResponse('<p>This renewal payment is no longer open. Return to the app and try again.</p>', 409);
    }

    const amount = feePaiseFromRupees(attempt.fee_amount || AGREEMENT_FEE_RUPEES);
    const keyId = await razorpayKeyId();
    const confirmUrl = `${String(Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '')}/functions/v1/renewal-checkout`;
    const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Agreement renewal fee</title>
  <style>
    body { font-family: sans-serif; margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
    main { max-width: 420px; margin: 40px auto; background: #fff; border-radius: 16px; padding: 24px; }
    button { width: 100%; height: 48px; border: 0; border-radius: 12px; background: #1e3a8a; color: #fff; font-size: 16px; font-weight: 700; }
    p { line-height: 1.5; }
  </style>
</head>
<body>
  <main>
    <h1>Agreement renewal fee</h1>
    <p>Pay ₹1,000 to renew this agreement. After payment, return to the Venkatesh Traders app.</p>
    <button id="pay" type="button">Pay ₹1,000</button>
    <p id="status"></p>
  </main>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
  <script>
    const statusEl = document.getElementById('status');
    const payButton = document.getElementById('pay');
    function openCheckout() {
      const checkout = new Razorpay({
        key: ${JSON.stringify(keyId)},
        amount: ${JSON.stringify(amount)},
        currency: 'INR',
        name: 'Venkatesh Traders',
        description: 'Agreement renewal fee',
        order_id: ${JSON.stringify(attempt.razorpay_order_id)},
        handler: async function (response) {
          statusEl.textContent = 'Confirming payment…';
          const result = await fetch(${JSON.stringify(confirmUrl)}, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              attempt_id: ${JSON.stringify(attempt.id)},
              token: ${JSON.stringify(token)},
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature
            })
          });
          const payload = await result.json().catch(() => ({}));
          statusEl.textContent = payload.paid
            ? 'Payment successful. Return to the Venkatesh Traders app.'
            : (payload.message || payload.error || 'Payment is being confirmed. Return to the app shortly.');
        }
      });
      checkout.open();
    }
    payButton.addEventListener('click', openCheckout);
    openCheckout();
  </script>
</body>
</html>`;
    return htmlResponse(page);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not open renewal checkout.';
    return htmlResponse(`<p>${escapeHtml(message)}</p>`, 400);
  }
});
