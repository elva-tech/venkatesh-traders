import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  AGREEMENT_FEE_PAISE,
  AGREEMENT_FEE_RUPEES,
  constantTimeEqual,
  feePaiseFromRupees,
  hmacSha256Hex,
  isCapturedAgreementPayment,
  sameInvestmentRequest,
} from './payment-core.mjs';

export { AGREEMENT_FEE_PAISE, AGREEMENT_FEE_RUPEES, constantTimeEqual, feePaiseFromRupees, hmacSha256Hex, isCapturedAgreementPayment, sameInvestmentRequest };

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

export function razorpayAuthorization(): string {
  const keyId = Deno.env.get('RAZORPAY_KEY_ID');
  const keySecret = Deno.env.get('RAZORPAY_KEY_SECRET');
  if (!keyId || !keySecret) throw new Error('Razorpay API credentials are not configured.');
  return `Basic ${btoa(`${keyId}:${keySecret}`)}`;
}

export function razorpayKeyId(): string {
  const keyId = Deno.env.get('RAZORPAY_KEY_ID');
  if (!keyId) throw new Error('Razorpay API credentials are not configured.');
  return keyId;
}
