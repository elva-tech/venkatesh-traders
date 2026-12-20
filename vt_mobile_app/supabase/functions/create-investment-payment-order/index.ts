import {
  AGREEMENT_FEE_RUPEES,
  createAdminClient,
  classifyRazorpayOrder,
  corsHeaders,
  feePaiseFromRupees,
  jsonResponse,
  isCapturedAgreementPayment,
  razorpayAuthorization,
  razorpayKeyId,
  requireUser,
  sameInvestmentRequest,
} from '../_shared/razorpay.ts';

type RequestBody = {
  request_key: string;
  title: string;
  fund_amount: number;
  bank_account_id: string;
  nominee_id: string;
  pay_date: string;
  referral_code?: string | null;
};

function normalizePayload(body: RequestBody) {
  const title = body.title.trim();
  const referral = body.referral_code?.trim().toUpperCase() || null;
  if (!title || title.length > 120) throw new Error('Enter a valid investment title.');
  if (!Number.isFinite(body.fund_amount) || body.fund_amount <= 0) {
    throw new Error('Enter a valid investment amount.');
  }
  if (!/^[0-9a-f-]{36}$/i.test(body.request_key)) throw new Error('Invalid payment request key.');
  if (!/^[0-9a-f-]{36}$/i.test(body.bank_account_id) || !/^[0-9a-f-]{36}$/i.test(body.nominee_id)) {
    throw new Error('Select a valid bank account and nominee.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.pay_date)) throw new Error('Select a valid pay date.');
  const parsedPayDate = new Date(`${body.pay_date}T00:00:00.000Z`);
  if (Number.isNaN(parsedPayDate.getTime()) || parsedPayDate.toISOString().slice(0, 10) !== body.pay_date) {
    throw new Error('Select a valid pay date.');
  }
  if (referral && !/^[A-Z0-9]{8}$/.test(referral)) throw new Error('Invalid referral code format.');
  return {
    title,
    fund_amount: Number(body.fund_amount.toFixed(2)),
    bank_account_id: body.bank_account_id,
    nominee_id: body.nominee_id,
    pay_date: body.pay_date,
    referral_code: referral,
  };
}

function exactCaseInsensitiveLikePattern(value: string): string {
  // The database's open-title index is case-insensitive. Escape LIKE wildcards
  // so customer-provided title characters are treated literally in the lookup.
  return value.replace(/[\\%_]/g, '\\$&');
}

function unresolvedTitleConflict(attempt: Record<string, unknown>, sameDetails: boolean) {
  return jsonResponse({
    error: sameDetails
      ? 'A matching payment setup is already in progress. Wait a few seconds and retry once.'
      : 'An unresolved investment request already uses this title with different details. Do not start another payment with this title. Resume the earlier request or contact the administrator to resolve it.',
    diagnostic: {
      attempt_id: attempt.id,
      existing_status: attempt.status,
      updated_at: attempt.updated_at,
      request_details_match: sameDetails,
    },
  }, 409);
}

async function inspectAttemptOrder(attempt: Record<string, any>) {
  const expectedFeePaise = feePaiseFromRupees(Number(attempt.fee_amount));
  if (attempt.status !== 'created' || !attempt.razorpay_order_id || expectedFeePaise === 0) {
    return { state: 'unknown' as const, paymentId: null as string | null };
  }
  const orderResponse = await fetch(
    `https://api.razorpay.com/v1/orders/${encodeURIComponent(attempt.razorpay_order_id)}`,
    { headers: { authorization: await razorpayAuthorization() } },
  );
  if (!orderResponse.ok) return { state: 'unknown' as const, paymentId: null };
  const order = await orderResponse.json();
  const paymentsResponse = await fetch(
    `https://api.razorpay.com/v1/orders/${encodeURIComponent(attempt.razorpay_order_id)}/payments`,
    { headers: { authorization: await razorpayAuthorization() } },
  );
  if (!paymentsResponse.ok) return { state: 'unknown' as const, paymentId: null };
  const payments = await paymentsResponse.json();
  const items = Array.isArray(payments.items) ? payments.items : null;
  const state = classifyRazorpayOrder(order, items, expectedFeePaise);
  const captured = (items ?? []).find((payment: Record<string, unknown>) =>
    isCapturedAgreementPayment(payment, attempt.razorpay_order_id, expectedFeePaise)
  );
  return { state, paymentId: captured?.id ? String(captured.id) : null };
}

async function supersedeUnpaidAttempt(admin: ReturnType<typeof createAdminClient>, attempt: Record<string, any>) {
  const { data: superseded, error } = await admin.from('investment_payment_attempts').update({
    status: 'failed',
    failure_reason: 'superseded_unpaid_order',
    updated_at: new Date().toISOString(),
  }).eq('id', attempt.id).eq('status', 'created').eq('razorpay_order_id', attempt.razorpay_order_id)
    .select('id').maybeSingle();
  if (error) throw new Error('Could not safely close the earlier unpaid payment attempt. Retry shortly.');
  return Boolean(superseded);
}

async function settleDifferentOpenAttempt(
  admin: ReturnType<typeof createAdminClient>,
  attempt: Record<string, any>,
) {
  if (attempt.status !== 'created' || !attempt.razorpay_order_id) {
    return unresolvedTitleConflict(attempt, false);
  }
  const inspected = await inspectAttemptOrder(attempt);
  if (inspected.state === 'paid' && inspected.paymentId) {
    const { data: investmentId, error } = await admin.rpc('complete_investment_payment', {
      p_attempt_id: attempt.id,
      p_payment_id: inspected.paymentId,
    });
    if (error || !investmentId) {
      return jsonResponse({
        payment_pending: true,
        message: 'The earlier payment is verified and that investment request is being finalized. Do not pay again.',
      }, 202);
    }
    return jsonResponse({ already_paid: true, investment_id: investmentId }, 200);
  }
  if (inspected.state === 'paid' || inspected.state === 'pending') {
    return jsonResponse({
      payment_pending: true,
      message: 'The earlier payment is being confirmed. Do not start another payment with this title.',
    }, 202);
  }
  if (inspected.state === 'unpaid') {
    const released = await supersedeUnpaidAttempt(admin, attempt);
    if (released) return null;
  }
  if (inspected.state === 'unknown') {
    return jsonResponse({ error: 'Could not safely check the earlier payment order. Please retry shortly.' }, 503);
  }
  return unresolvedTitleConflict(attempt, false);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const user = await requireUser(req);
    const body = await req.json() as RequestBody;
    const payload = normalizePayload(body);
    const admin = createAdminClient();

    const { data: settings, error: settingsError } = await admin.from('admin_portal_settings')
      .select('min_investment_amount, max_investment_amount').eq('id', 1).maybeSingle();
    if (settingsError || !settings) throw new Error('Investment limits are unavailable. Try again later.');
    const minAmount = Number((settings as Record<string, unknown>).min_investment_amount);
    const maxAmount = Number((settings as Record<string, unknown>).max_investment_amount);
    if (!Number.isFinite(minAmount) || !Number.isFinite(maxAmount) ||
        payload.fund_amount < minAmount || payload.fund_amount > maxAmount) {
      throw new Error('The investment amount is outside the current limits.');
    }

    const [bank, nominee] = await Promise.all([
      admin.from('bank_accounts').select('id').eq('id', payload.bank_account_id).eq('user_id', user.id).maybeSingle(),
      admin.from('nominees').select('id').eq('id', payload.nominee_id).eq('user_id', user.id).maybeSingle(),
    ]);
    if (bank.error || !bank.data || nominee.error || !nominee.data) {
      throw new Error('The selected bank account or nominee does not belong to this account.');
    }
    if (payload.referral_code) {
      const { data: referral, error } = await admin.from('referral_codes')
        .select('user_id').eq('referral_code', payload.referral_code).maybeSingle();
      if (error || !referral || referral.user_id === user.id) throw new Error('The referral code is invalid.');
    }

    const { data: byKey } = await admin.from('investment_payment_attempts')
      .select('*').eq('user_id', user.id).eq('request_key', body.request_key).maybeSingle();
    let attempt = byKey;

    if (attempt && !sameInvestmentRequest(attempt.request_payload as Record<string, unknown>, payload)) {
      return jsonResponse({ error: 'This idempotency key was already used for different investment details.' }, 409);
    }

    if (!attempt) {
      // Find by title directly. A limit over the user's newest attempts can miss
      // an older unresolved attempt and then collide with the unique open-title index.
      const { data: openTitleAttempt, error: openError } = await admin.from('investment_payment_attempts')
        .select('*').eq('user_id', user.id).in('status', ['creating', 'created'])
        .ilike('request_payload->>title', exactCaseInsensitiveLikePattern(payload.title))
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (openError) throw new Error('Could not check existing payment attempts.');
      if (openTitleAttempt) {
        const matches = sameInvestmentRequest(
          openTitleAttempt.request_payload as Record<string, unknown>,
          payload,
        );
        if (!matches) {
          // The payout date is chosen from today's cycle, so a retry days later
          // is a different request even when the customer kept the same title.
          // An unpaid earlier order, including one whose checkout was attempted
          // and then cancelled, must not block the new request. A captured fee
          // is completed instead of opening a second payment.
          const settled = await settleDifferentOpenAttempt(admin, openTitleAttempt);
          if (settled) return settled;
          attempt = null;
        } else {
          attempt = openTitleAttempt;
        }
      }
    }

    if (attempt?.status === 'paid' && attempt.investment_id) {
      return jsonResponse({ already_paid: true, investment_id: attempt.investment_id }, 200);
    }

    const { data: existingTitle, error: existingTitleError } = await admin.from('investments')
      .select('id').eq('user_id', user.id).ilike('name', payload.title).limit(1);
    if (existingTitleError) throw new Error('Could not validate the investment title.');
    if ((existingTitle ?? []).length) throw new Error('An investment already uses this title. Choose another title.');

    if (attempt?.status === 'created' && attempt.razorpay_order_id) {
      const attemptFeeRupees = Number(attempt.fee_amount);
      const attemptFeePaise = feePaiseFromRupees(attemptFeeRupees);
      if (attemptFeePaise === 0) {
        return jsonResponse({ error: 'The saved payment attempt has an invalid fee. Contact the administrator; no new payment was started.' }, 409);
      }
      const existingOrderResponse = await fetch(
        `https://api.razorpay.com/v1/orders/${encodeURIComponent(attempt.razorpay_order_id)}`,
        { headers: { authorization: await razorpayAuthorization() } },
      );
      if (!existingOrderResponse.ok) {
        return jsonResponse({ error: 'Could not safely check the existing payment order. Please retry shortly.' }, 503);
      }
      const existingOrder = await existingOrderResponse.json();
      if (existingOrder.amount !== attemptFeePaise || existingOrder.currency !== 'INR') {
        return jsonResponse({
          error: 'The saved Razorpay order amount does not match its database payment attempt. Do not pay this order; contact the administrator.',
          diagnostic: { attempt_id: attempt.id, attempt_fee_rupees: attemptFeeRupees },
        }, 409);
      }
      if (existingOrder.status === 'paid') {
        const paymentsResponse = await fetch(
          `https://api.razorpay.com/v1/orders/${encodeURIComponent(attempt.razorpay_order_id)}/payments`,
          { headers: { authorization: await razorpayAuthorization() } },
        );
        if (!paymentsResponse.ok) {
          return jsonResponse({ payment_pending: true,
            message: 'Your payment is being confirmed. Please do not retry it.' }, 202);
        }
        const payments = await paymentsResponse.json();
        const capturedPayment = (Array.isArray(payments.items) ? payments.items : []).find((payment: Record<string, unknown>) =>
          isCapturedAgreementPayment(payment, attempt.razorpay_order_id, attemptFeePaise)
        );
        if (!capturedPayment) {
          return jsonResponse({ payment_pending: true,
            message: 'Your payment is being confirmed. Please do not retry it.' }, 202);
        }
        const { data: investmentId, error: completeError } = await admin.rpc('complete_investment_payment', {
          p_attempt_id: attempt.id,
          p_payment_id: capturedPayment.id,
        });
        if (completeError || !investmentId) {
          return jsonResponse({ payment_pending: true,
            message: 'Your payment is verified and your request is being finalized. Please do not retry it.' }, 202);
        }
        return jsonResponse({ already_paid: true, investment_id: investmentId }, 200);
      }
      if (attemptFeeRupees !== AGREEMENT_FEE_RUPEES) {
        return jsonResponse({
          error: `This earlier order is for ₹${attemptFeeRupees.toLocaleString('en-IN')}, while new requests require ₹${AGREEMENT_FEE_RUPEES.toLocaleString('en-IN')}. It was not opened. Contact the administrator to resolve the old order.`,
          diagnostic: { attempt_id: attempt.id, attempt_fee_rupees: attemptFeeRupees },
        }, 409);
      }
      return jsonResponse({
        attempt_id: attempt.id,
        order_id: attempt.razorpay_order_id,
        amount: attemptFeePaise,
        currency: 'INR',
        key_id: await razorpayKeyId(),
        fee_display: `₹${attemptFeeRupees.toLocaleString('en-IN')}`,
      });
    }
    if (attempt?.status === 'creating') {
      return unresolvedTitleConflict(attempt, true);
    }
    if (attempt?.status === 'failed') {
      const { data: claimed, error } = await admin.from('investment_payment_attempts').update({
        status: 'creating', failure_reason: null, razorpay_order_id: null, updated_at: new Date().toISOString(),
      }).eq('id', attempt.id).eq('status', 'failed').select('*').maybeSingle();
      if (error) throw new Error('Could not restart the payment attempt.');
      if (!claimed) {
        return jsonResponse({
          error: 'This previous payment attempt is already being resumed. Wait a few seconds, then retry once.',
          diagnostic: { attempt_id: attempt.id },
        }, 409);
      }
      attempt = claimed;
    }

    if (!attempt) {
      const { data, error } = await admin.from('investment_payment_attempts').insert({
        user_id: user.id,
        request_key: body.request_key,
        request_payload: payload,
        fee_amount: AGREEMENT_FEE_RUPEES,
        currency: 'INR',
        status: 'creating',
      }).select('*').single();
      if (error || !data) {
        // A concurrent retry may have inserted the key after the lookup above.
        const { data: raced } = await admin.from('investment_payment_attempts')
          .select('*').eq('user_id', user.id).eq('request_key', body.request_key).maybeSingle();
        if (raced?.status === 'created' && raced.razorpay_order_id) {
          const racedFeeRupees = Number(raced.fee_amount);
          const racedFeePaise = feePaiseFromRupees(racedFeeRupees);
          if (racedFeePaise === 0) {
            return jsonResponse({ error: 'The existing payment attempt has an invalid fee. Contact the administrator.' }, 409);
          }
          if (racedFeeRupees !== AGREEMENT_FEE_RUPEES) {
            return jsonResponse({
              error: `This earlier order is for ₹${racedFeeRupees.toLocaleString('en-IN')}, while new requests require ₹${AGREEMENT_FEE_RUPEES.toLocaleString('en-IN')}. It was not opened. Contact the administrator to resolve the old order.`,
              diagnostic: { attempt_id: raced.id, attempt_fee_rupees: racedFeeRupees },
            }, 409);
          }
          return jsonResponse({ attempt_id: raced.id, order_id: raced.razorpay_order_id,
            amount: racedFeePaise, currency: 'INR', key_id: await razorpayKeyId(),
            fee_display: `₹${racedFeeRupees.toLocaleString('en-IN')}` });
        }
        if (raced?.status === 'creating') {
          return jsonResponse({
            error: 'This same payment request is already being prepared. Wait a few seconds, then retry once.',
            diagnostic: { request_key: body.request_key, attempt_id: raced.id, status: raced.status },
          }, 409);
        }

        if (error?.code === '23505') {
          const { data: titleConflict } = await admin.from('investment_payment_attempts')
            .select('*').eq('user_id', user.id).in('status', ['creating', 'created'])
            .ilike('request_payload->>title', exactCaseInsensitiveLikePattern(payload.title))
            .order('created_at', { ascending: false }).limit(1).maybeSingle();
          if (titleConflict) {
            const matches = sameInvestmentRequest(
              titleConflict.request_payload as Record<string, unknown>,
              payload,
            );
            if (!matches) {
              const settled = await settleDifferentOpenAttempt(admin, titleConflict);
              if (settled) return settled;
              return jsonResponse({
                error: 'The earlier unpaid request was closed. Retry once to start the new payment.',
                diagnostic: { attempt_id: titleConflict.id },
              }, 409);
            }
            if (matches && titleConflict.status === 'created' && titleConflict.razorpay_order_id) {
              const titleFeeRupees = Number(titleConflict.fee_amount);
              const titleFeePaise = feePaiseFromRupees(titleFeeRupees);
              if (titleFeePaise === 0) {
                return jsonResponse({ error: 'The existing payment attempt has an invalid fee. Contact the administrator.' }, 409);
              }
              const titleOrderResponse = await fetch(
                `https://api.razorpay.com/v1/orders/${encodeURIComponent(titleConflict.razorpay_order_id)}`,
                { headers: { authorization: await razorpayAuthorization() } },
              );
              if (!titleOrderResponse.ok) {
                return jsonResponse({ error: 'Could not safely check the existing payment order. Please retry shortly.' }, 503);
              }
              const titleOrder = await titleOrderResponse.json();
              if (titleOrder.amount !== titleFeePaise || titleOrder.currency !== 'INR') {
                return jsonResponse({
                  error: 'The saved Razorpay order amount does not match its database payment attempt. Do not pay this order; contact the administrator.',
                  diagnostic: { attempt_id: titleConflict.id, attempt_fee_rupees: titleFeeRupees },
                }, 409);
              }
              if (titleOrder.status === 'paid') {
                return jsonResponse({
                  payment_pending: true,
                  message: 'This earlier order has a payment recorded. Do not pay again; it is being reconciled.',
                }, 202);
              }
              if (titleFeeRupees !== AGREEMENT_FEE_RUPEES) {
                return jsonResponse({
                  error: `This earlier order is for ₹${titleFeeRupees.toLocaleString('en-IN')}, while new requests require ₹${AGREEMENT_FEE_RUPEES.toLocaleString('en-IN')}. It was not opened. Contact the administrator to resolve the old order.`,
                  diagnostic: { attempt_id: titleConflict.id, attempt_fee_rupees: titleFeeRupees },
                }, 409);
              }
              return jsonResponse({
                attempt_id: titleConflict.id,
                order_id: titleConflict.razorpay_order_id,
                amount: titleFeePaise,
                currency: 'INR',
                key_id: await razorpayKeyId(),
                fee_display: `₹${titleFeeRupees.toLocaleString('en-IN')}`,
              });
            }
            return unresolvedTitleConflict(titleConflict, matches);
          }
          return jsonResponse({
            error: 'The database rejected this request as a duplicate. No payment was started. Contact the administrator with the diagnostic code.',
            diagnostic: { database_code: error.code, constraint: error.message },
          }, 409);
        }

        if (error?.code === '23514' && /fee_amount/i.test(error.message ?? '')) {
          return jsonResponse({
            error: 'The database fee constraint rejected this payment amount. Apply the latest agreement-fee migration, then retry.',
            diagnostic: { database_code: error.code, constraint: error.message },
          }, 500);
        }

        return jsonResponse({
          error: 'Could not create the payment attempt in the database.',
          diagnostic: {
            database_code: error?.code ?? 'unknown',
            database_message: error?.message ?? 'Insert returned no row and no database error.',
            details: error?.details ?? null,
            hint: error?.hint ?? null,
          },
        }, 500);
      }
      attempt = data;
    }

    const attemptFeeRupees = Number(attempt.fee_amount);
    const attemptFeePaise = feePaiseFromRupees(attemptFeeRupees);
    if (attemptFeePaise === 0) {
      await admin.from('investment_payment_attempts').update({
        status: 'failed', failure_reason: 'invalid_saved_fee_amount', updated_at: new Date().toISOString(),
      }).eq('id', attempt.id).eq('status', 'creating');
      return jsonResponse({ error: 'The saved payment attempt has an invalid fee. Contact the administrator; no payment was started.' }, 500);
    }

    const keyId = await razorpayKeyId();
    const orderResponse = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        authorization: await razorpayAuthorization(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        amount: attemptFeePaise,
        currency: 'INR',
        receipt: attempt.id,
        notes: { investment_payment_attempt_id: attempt.id, user_id: user.id },
        partial_payment: false,
      }),
    });
    const order = await orderResponse.json();
    if (!orderResponse.ok || !order.id) {
      await admin.from('investment_payment_attempts').update({
        status: 'failed', failure_reason: 'razorpay_order_creation_failed', updated_at: new Date().toISOString(),
      }).eq('id', attempt.id);
      return jsonResponse({ error: 'Razorpay could not create the payment order. Please try again.' }, 502);
    }

    const { error: updateError } = await admin.from('investment_payment_attempts').update({
      status: 'created', razorpay_order_id: order.id, updated_at: new Date().toISOString(),
    }).eq('id', attempt.id);
    if (updateError) return jsonResponse({ error: 'The payment order could not be safely recorded. Contact support before retrying.' }, 500);

    return jsonResponse({
      attempt_id: attempt.id,
      order_id: order.id,
      amount: attemptFeePaise,
      currency: 'INR',
      key_id: keyId,
      fee_display: `₹${attemptFeeRupees.toLocaleString('en-IN')}`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Payment order could not be created.';
    const status = message.includes('Sign in') || message.includes('session') ? 401 : 400;
    return jsonResponse({ error: message }, status);
  }
});
