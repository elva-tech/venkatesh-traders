import { readPortalSession } from './authService';
import { supabase } from '../lib/supabase';
import { parseRpcError } from '../utils/format';

const MAX_BYTES = 8 * 1024 * 1024;

function portalToken(): string {
  const token = readPortalSession()?.token;
  if (!token) throw new Error('Sign in again to continue.');
  return token;
}

function mimeFromFile(file: File): string {
  if (file.type) return file.type;
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'heic') return 'image/heic';
  return 'image/jpeg';
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Receipt image could not be read.'));
    reader.readAsDataURL(file);
  });
}

async function invokeReceipt(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('investment-receipt', {
    body: { ...body, admin_token: portalToken() },
  });
  if (error) {
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      const raw = await context.clone().text().catch(() => '');
      try {
        const parsed = JSON.parse(raw) as { error?: string };
        if (parsed.error) throw new Error(parsed.error);
      } catch (parseError) {
        if (parseError instanceof Error && parseError.message !== 'Unexpected end of JSON input') {
          if (raw && parseError.message !== raw) throw parseError;
        }
      }
      if (raw.trim()) throw new Error(raw.trim());
    }
    throw new Error(parseRpcError(error));
  }
  if (data?.error) {
    throw new Error(String(data.error));
  }
  return data as Record<string, unknown>;
}

export async function uploadAdminInvestmentReceipt(investmentId: string, file: File): Promise<void> {
  if (file.size <= 0 || file.size > MAX_BYTES) {
    throw new Error('Receipt image must be 8 MB or smaller.');
  }
  await invokeReceipt({
    action: 'upload',
    investment_id: investmentId,
    file_name: file.name,
    content_type: mimeFromFile(file),
    file_base64: await fileToBase64(file),
  });
}

export async function getAdminInvestmentReceiptUrl(investmentId: string): Promise<string> {
  const data = await invokeReceipt({
    action: 'view',
    investment_id: investmentId,
  });
  const url = String(data.url ?? '');
  if (!url) throw new Error('Receipt could not be opened.');
  return url;
}
