import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  AGREEMENT_FEE_PAISE,
  AGREEMENT_FEE_RUPEES,
  classifyRazorpayOrder,
  constantTimeEqual,
  feePaiseFromRupees,
  hmacSha256Hex,
  isCapturedAgreementPayment,
  sameInvestmentRequest,
} from './payment-core.mjs';

export { AGREEMENT_FEE_PAISE, AGREEMENT_FEE_RUPEES, classifyRazorpayOrder, constantTimeEqual, feePaiseFromRupees, hmacSha256Hex, isCapturedAgreementPayment, sameInvestmentRequest };

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(), 'content-type': 'application/json; charset=utf-8' },
  });
}

export function corsHeaders(): Record<string, string> {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
  };
}

function getSupabaseKeys(): { publishable: string; secret: string } {
  const publishableKeys = Deno.env.get('SUPABASE_PUBLISHABLE_KEYS');
  const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
  const publishable = publishableKeys
    ? JSON.parse(publishableKeys).default
    : Deno.env.get('SUPABASE_ANON_KEY');
  const secret = secretKeys
    ? JSON.parse(secretKeys).default
    : Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!publishable || !secret) throw new Error('Supabase function keys are not configured.');
  return { publishable, secret };
}

export function createAdminClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const { secret } = getSupabaseKeys();
  if (!url) throw new Error('SUPABASE_URL is not configured.');
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function requireUser(req: Request) {
  const authorization = req.headers.get('authorization');
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new Error('Sign in is required.');

  const url = Deno.env.get('SUPABASE_URL');
  const { publishable } = getSupabaseKeys();
  if (!url) throw new Error('SUPABASE_URL is not configured.');
  const client = createClient(url, publishable, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Error('Your session is invalid or expired. Sign in again.');
  return data.user;
}

export type RazorpayCredentials = {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
};

export async function getRazorpayCredentials(): Promise<RazorpayCredentials> {
  const keyId = String(Deno.env.get('RAZORPAY_KEY_ID') ?? '');
  const keySecret = String(Deno.env.get('RAZORPAY_KEY_SECRET') ?? '');
  const webhookSecret = String(Deno.env.get('RAZORPAY_WEBHOOK_SECRET') ?? '');
  if (!keyId || !keySecret) throw new Error('Razorpay API credentials are not configured.');
  return { keyId, keySecret, webhookSecret };
}

export async function razorpayAuthorization(): Promise<string> {
  const { keyId, keySecret } = await getRazorpayCredentials();
  return `Basic ${btoa(`${keyId}:${keySecret}`)}`;
}

export async function razorpayKeyId(): Promise<string> {
  return (await getRazorpayCredentials()).keyId;
}

export async function renewalCheckoutToken(attemptId: string, orderId: string): Promise<string> {
  const { keySecret } = await getRazorpayCredentials();
  return hmacSha256Hex(keySecret, `${attemptId}|${orderId}`);
}

export async function renewalCheckoutUrl(attemptId: string, orderId: string): Promise<string> {
  const base = String(Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
  if (!base) throw new Error('SUPABASE_URL is not configured.');
  const token = await renewalCheckoutToken(attemptId, orderId);
  return `${base}/functions/v1/renewal-checkout?attempt_id=${encodeURIComponent(attemptId)}&token=${encodeURIComponent(token)}`;
}

export async function refundCapturedInvestmentFee(
  paymentId: string,
  attemptId: string,
  amountPaise: number,
  reason: 'superseded_unpaid_order' | 'duplicate_title_payment',
) {
  if (!paymentId || !attemptId || !Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new Error('Refund details for the superseded payment are invalid.');
  }
  const response = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`,
    {
      method: 'POST',
      headers: {
        authorization: await razorpayAuthorization(),
        'content-type': 'application/json',
        'X-Refund-Idempotency': `investment-attempt-${attemptId}`,
      },
      body: JSON.stringify({
        amount: amountPaise,
        receipt: attemptId,
        notes: { reason, attempt_id: attemptId },
      }),
    },
  );
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.id || result.payment_id !== paymentId || result.amount !== amountPaise) {
    console.error('Investment fee refund request failed:', response.status, result?.error?.description ?? 'Invalid refund response');
    throw new Error('Could not safely confirm the refund for this investment fee.');
  }
  return result as { id: string; payment_id: string; amount: number; status?: string };
}

export async function refundCapturedRenewalFee(paymentId: string, attemptId: string, amountPaise: number) {
  const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: 'POST',
    headers: {
      authorization: await razorpayAuthorization(),
      'content-type': 'application/json',
      'X-Refund-Idempotency': `renewal-attempt-${attemptId}`,
    },
    body: JSON.stringify({ amount: amountPaise, receipt: attemptId, notes: { reason: 'pending_renewal_conflict', attempt_id: attemptId } }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.id || result.payment_id !== paymentId || result.amount !== amountPaise) {
    throw new Error('Could not safely confirm the renewal fee refund.');
  }
  return result as { id: string; payment_id: string; amount: number; status?: string };
}
