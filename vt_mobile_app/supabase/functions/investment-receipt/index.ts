import {
  corsHeaders,
  createAdminClient,
  jsonResponse,
  requireUser,
} from '../_shared/razorpay.ts';

const BUCKET = 'investment-receipts';
const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
]);
const UPLOAD_STATUSES = new Set(['Pending', 'Under Review', 'Active']);

type ReceiptBody = {
  action?: string;
  investment_id?: string;
  admin_token?: string;
  file_name?: string;
  content_type?: string;
  file_base64?: string;
};

function extensionFor(contentType: string, fileName: string): string {
  const fromName = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(fromName)) {
    return fromName === 'jpeg' ? 'jpg' : fromName;
  }
  if (contentType === 'image/png') return 'png';
  if (contentType === 'image/webp') return 'webp';
  if (contentType === 'image/heic') return 'heic';
  return 'jpg';
}

function decodeBase64(value: string): Uint8Array {
  const cleaned = value.includes(',') ? value.slice(value.indexOf(',') + 1) : value;
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function requireAdmin(adminToken: string | undefined) {
  const admin = createAdminClient();
  const { error } = await admin.rpc('admin_portal_session_username', {
    p_token: adminToken ?? '',
  });
  if (error) {
    throw new Error('Sign in again to continue.');
  }
  return admin;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const body = await req.json() as ReceiptBody;
    const investmentId = String(body.investment_id ?? '').trim();
    if (!investmentId) return jsonResponse({ error: 'Investment is required.' }, 400);

    const adminClient = createAdminClient();
    const isAdmin = Boolean(body.admin_token);
    let customerId: string | null = null;

    if (isAdmin) {
      await requireAdmin(body.admin_token);
    } else {
      const user = await requireUser(req);
      customerId = user.id;
    }

    const { data: investment, error } = await adminClient
      .from('investments')
      .select('id, user_id, status, receipt_path')
      .eq('id', investmentId)
      .maybeSingle();

    if (error || !investment) {
      return jsonResponse({ error: 'Investment not found.' }, 404);
    }
    if (customerId && investment.user_id !== customerId) {
      return jsonResponse({ error: 'Investment not found.' }, 404);
    }

    if (body.action === 'view') {
      if (!isAdmin) {
        return jsonResponse({ error: 'Only an administrator can view this receipt.' }, 403);
      }
      if (!investment.receipt_path) {
        return jsonResponse({ error: 'No receipt uploaded.', has_receipt: false }, 404);
      }
      const { data: signed, error: signError } = await adminClient.storage
        .from(BUCKET)
        .createSignedUrl(investment.receipt_path, 60);
      if (signError || !signed?.signedUrl) {
        return jsonResponse({ error: 'Receipt could not be opened.' }, 500);
      }
      return jsonResponse({ has_receipt: true, url: signed.signedUrl });
    }

    if (body.action !== 'upload') {
      return jsonResponse({ error: 'Unknown receipt action.' }, 400);
    }
    if (investment.receipt_path) {
      return jsonResponse({ error: 'A receipt is already uploaded and cannot be replaced.' }, 409);
    }
    if (!UPLOAD_STATUSES.has(String(investment.status))) {
      return jsonResponse({ error: 'A receipt can be uploaded only while the investment is pending or approved.' }, 400);
    }

    const contentType = String(body.content_type ?? '').toLowerCase();
    if (!ALLOWED_TYPES.has(contentType)) {
      return jsonResponse({ error: 'Upload a JPG, PNG, WEBP, or HEIC image.' }, 400);
    }
    if (!body.file_base64) {
      return jsonResponse({ error: 'Receipt image is required.' }, 400);
    }

    const bytes = decodeBase64(body.file_base64);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
      return jsonResponse({ error: 'Receipt image must be 8 MB or smaller.' }, 400);
    }

    const path = `${investment.user_id}/${investment.id}/receipt.${extensionFor(contentType, String(body.file_name ?? ''))}`;
    const { error: uploadError } = await adminClient.storage.from(BUCKET).upload(path, bytes, {
      contentType,
      upsert: false,
    });
    if (uploadError) {
      return jsonResponse({ error: uploadError.message || 'Receipt could not be uploaded.' }, 400);
    }

    const { data: updated, error: updateError } = await adminClient
      .from('investments')
      .update({ receipt_path: path })
      .eq('id', investment.id)
      .is('receipt_path', null)
      .select('id')
      .maybeSingle();

    if (updateError || !updated) {
      await adminClient.storage.from(BUCKET).remove([path]);
      return jsonResponse({ error: 'A receipt is already uploaded and cannot be replaced.' }, 409);
    }

    return jsonResponse({ ok: true, has_receipt: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Receipt request failed.';
    const status = message.includes('Sign in') || message.includes('session') ? 401 : 400;
    return jsonResponse({ error: message }, status);
  }
});
