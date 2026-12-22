import { supabase } from '../lib/supabase';
import { getEdgeFunctionErrorMessage } from './edgeFunctionError';
import { getSupabaseUrl } from '../lib/env';

const MAX_BYTES = 8 * 1024 * 1024;

function mimeFromFileName(fileName: string): string {
  const extension = fileName.split('.').pop()?.toLowerCase();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'heic') return 'image/heic';
  return 'image/jpeg';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export async function uploadInvestmentReceipt(
  investmentId: string,
  localUri: string,
  fileName: string
): Promise<void> {
  const response = await fetch(localUri);
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) {
    throw new Error('Receipt image must be 8 MB or smaller.');
  }

  const { data, error } = await supabase.functions.invoke('investment-receipt', {
    body: {
      action: 'upload',
      investment_id: investmentId,
      file_name: fileName,
      content_type: mimeFromFileName(fileName),
      file_base64: arrayBufferToBase64(buffer),
    },
  });

  if (error) {
    const message = await getEdgeFunctionErrorMessage(
      error,
      'Upload investment receipt',
      'investment-receipt',
      getSupabaseUrl()
    );
    throw new Error(message || 'Receipt could not be uploaded.');
  }

  if (data?.error) {
    throw new Error(String(data.error));
  }
}

export function canUploadInvestmentReceipt(status: string, receiptUploaded: boolean): boolean {
  if (receiptUploaded) return false;
  return status === 'Pending' || status === 'Under Review' || status === 'Active';
}
