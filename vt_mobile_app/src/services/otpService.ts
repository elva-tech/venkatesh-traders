import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { OtpMode } from '../types/otp';
import { completeMpinRecovery } from './profileService';

export type OtpActionResponse = {
  success: boolean;
  message: string;
  expiresIn?: number;
  requestId?: string;
  maskedPhone?: string;
  resetToken?: string;
};

type EdgeOtpBody = {
  action: 'send' | 'resend' | 'verify' | 'completePasswordReset';
  mode?: OtpMode;
  email?: string;
  mobileNumber?: string;
  otp?: string;
  resetToken?: string;
  newPassword?: string;
};

async function readEdgeFunctionErrorMessage(
  error: FunctionsHttpError
): Promise<string> {
  try {
    const body = (await error.context.json()) as { message?: string };
    if (body?.message) {
      return body.message;
    }
  } catch {
    // Fall through to generic message.
  }

  return error.message;
}

async function invokePasswordResetEdgeFunction(
  body: EdgeOtpBody
): Promise<OtpActionResponse> {
  const { data, error } = await supabase.functions.invoke<OtpActionResponse>(
    'otp',
    { body }
  );

  if (error) {
    if (error instanceof FunctionsHttpError) {
      throw new Error(await readEdgeFunctionErrorMessage(error));
    }

    if (error.message?.includes('Requested function was not found')) {
      throw new Error('OTP edge function is not deployed.');
    }

    throw new Error(error.message ?? 'Password reset request failed.');
  }

  if (!data?.success) {
    throw new Error(data?.message ?? 'Password reset request failed.');
  }

  return {
    success: true,
    message: data.message ?? 'Password updated successfully.',
  };
}

function isRpcUnavailable(message: string): boolean {
  return (
    message.includes('008_otp_recovery') ||
    message.includes('022_mpin') ||
    message.includes('023_split') ||
    message.includes('Requested function was not found') ||
    (message.includes('function') && message.includes('not found'))
  );
}

export async function sendOtp(options?: {
  mode?: OtpMode;
  email?: string;
  userId?: string;
  mobileNumber?: string;
}): Promise<OtpActionResponse> {
  const mode = options?.mode ?? 'registration';
  return invokeOtpAction('send', mode, options);
}

export async function resendOtp(options?: {
  mode?: OtpMode;
  email?: string;
  userId?: string;
  mobileNumber?: string;
}): Promise<OtpActionResponse> {
  const mode = options?.mode ?? 'registration';
  return invokeOtpAction('resend', mode, options);
}

export async function verifyOtp(
  otp: string,
  options?: {
    mode?: OtpMode;
    email?: string;
    userId?: string;
    mobileNumber?: string;
  }
): Promise<OtpActionResponse> {
  const cleaned = otp.replace(/\D/g, '');

  if (!/^\d{6}$/.test(cleaned)) {
    throw new Error('Please enter a valid 6-digit OTP.');
  }

  const mode = options?.mode ?? 'registration';
  return invokeOtpAction('verify', mode, { ...options, otp: cleaned });
}

async function invokeOtpAction(
  action: 'send' | 'resend' | 'verify',
  mode: OtpMode,
  options?: { email?: string; userId?: string; mobileNumber?: string; otp?: string }
): Promise<OtpActionResponse> {
  const body: EdgeOtpBody = {
    action,
    mode,
    email: options?.email?.trim().toLowerCase(),
    mobileNumber: options?.mobileNumber?.trim(),
    otp: options?.otp,
  };
  return invokeOtpFunction(body);
}

export async function completeMpinReset(
  email: string,
  newMpin: string
): Promise<OtpActionResponse> {
  const normalizedEmail = email.trim().toLowerCase();

  try {
    await completeMpinRecovery(normalizedEmail, newMpin);
    return {
      success: true,
      message: 'MPIN updated successfully.',
    };
  } catch (rpcError) {
    const rpcMessage =
      rpcError instanceof Error ? rpcError.message : 'MPIN reset failed.';

    if (!isRpcUnavailable(rpcMessage)) {
      throw rpcError instanceof Error ? rpcError : new Error(rpcMessage);
    }

    // Legacy edge fallback (may still write Auth password — prefer migration 023).
    return invokePasswordResetEdgeFunction({
      action: 'completePasswordReset',
      mode: 'forgotMpin',
      email: normalizedEmail,
      newPassword: newMpin,
    });
  }
}

export async function completePasswordReset(
  recovery: { email?: string; mobileNumber?: string },
  otp: string,
  resetToken: string,
  newPassword: string
): Promise<OtpActionResponse> {
  return invokeOtpFunction({
    action: 'completePasswordReset',
    mode: 'forgotPassword',
    email: recovery.email?.trim().toLowerCase(),
    mobileNumber: recovery.mobileNumber?.trim(),
    otp: otp.replace(/\D/g, ''),
    resetToken,
    newPassword,
  });
}

async function invokeOtpFunction(body: EdgeOtpBody): Promise<OtpActionResponse> {
  const { data, error } = await supabase.functions.invoke<OtpActionResponse>('otp', { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      throw new Error(await readEdgeFunctionErrorMessage(error));
    }
    if (error.message?.includes('Requested function was not found')) {
      throw new Error('OTP service is not deployed. Deploy the Supabase otp function.');
    }
    throw new Error(error.message ?? 'OTP request failed.');
  }
  if (!data?.success) {
    throw new Error(data?.message ?? 'OTP request failed.');
  }
  return data;
}
