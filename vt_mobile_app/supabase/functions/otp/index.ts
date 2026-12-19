import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const OTP_BASE_URL = 'https://api.notify.elvatech.in';
const RESET_AUTHORIZATION_MINUTES = 10;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
};

type OtpAction =
  | 'send'
  | 'resend'
  | 'verify'
  | 'resetPassword'
  | 'completePasswordReset';
type OtpMode = 'registration' | 'recovery' | 'forgotPassword' | 'adminForgotPassword';

const ADMIN_RECOVERY_PHONE = '918123852228';

type OtpRequestBody = {
  action?: OtpAction;
  mode?: OtpMode;
  otp?: string;
  email?: string;
  mobileNumber?: string;
  resetToken?: string;
  newPassword?: string;
};

type OtpProviderResponse = {
  success?: boolean;
  message?: string;
  expiresIn?: number;
  requestId?: string;
};

type ProfileRow = {
  user_id: string;
  mobile_number: string;
  email_address: string | null;
};

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

function normalizeOtpMode(mode: OtpMode | undefined): 'registration' | 'recovery' {
  if (mode === 'recovery' || mode === 'forgotPassword' || mode === 'forgotMpin') {
    return 'recovery';
  }
  return 'registration';
}

function normalizePhoneForOtp(mobile: string): string {
  const digits = mobile.replace(/\D/g, '');

  if (digits.length === 12 && digits.startsWith('91')) {
    return digits;
  }

  if (digits.length === 10) {
    return `91${digits}`;
  }

  if (digits.startsWith('91')) {
    return digits;
  }

  return `91${digits}`;
}

function maskMobileNumber(mobile: string): string {
  const digits = mobile.replace(/\D/g, '');
  const local = digits.startsWith('91') ? digits.slice(2) : digits;
  if (local.length < 5) {
    return mobile.trim() || '—';
  }
  return `+91 ${local.slice(0, 5)}XXXXX`;
}

function validatePasswordComplexity(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Z]/.test(password)) return 'Password must contain at least 1 uppercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must contain at least 1 number.';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must contain at least 1 special character.';
  return null;
}

async function callOtpProvider(
  path: 'send' | 'resend' | 'verify',
  phone: string,
  otp?: string
): Promise<OtpProviderResponse> {
  const appId = Deno.env.get('OTP_APP_ID') ?? 'eNandi';
  const apiKey = Deno.env.get('OTP_API_KEY');
  const brandId = Deno.env.get('OTP_BRAND_ID') ?? 'elva-sales';

  if (!apiKey) {
    throw new Error('OTP provider is not configured on the server.');
  }

  const payload: Record<string, string> = {
    appId,
    apiKey,
    brandId,
    phone,
  };

  if (path === 'verify') {
    if (!otp) {
      throw new Error('OTP is required.');
    }
    payload.otp = otp;
  }

  const response = await fetch(`${OTP_BASE_URL}/otp/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  let body: OtpProviderResponse;
  try {
    body = (await response.json()) as OtpProviderResponse;
  } catch {
    throw new Error('Unexpected response from OTP provider.');
  }

  if (!response.ok) {
    return {
      success: false,
      message: body.message ?? `OTP provider request failed (${response.status}).`,
    };
  }

  return body;
}

async function getRecoveryProfile(
  supabaseAdmin: ReturnType<typeof createClient>,
  input: { email?: string; mobileNumber?: string }
): Promise<ProfileRow | null> {
  if (input.mobileNumber?.trim()) {
    const { data, error } = await supabaseAdmin.rpc('get_password_reset_profile_by_mobile', {
      p_mobile: input.mobileNumber.trim(),
    });
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as ProfileRow[];
    if (rows.length > 1) {
      throw new Error('This mobile number is linked to more than one account. Contact support.');
    }
    return rows[0] ?? null;
  }

  const email = input.email?.trim().toLowerCase();
  if (!email) return null;
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('user_id, mobile_number, email_address')
    .eq('email_address', email)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as ProfileRow | null) ?? null;
}

async function getRegistrationProfile(
  supabaseUser: ReturnType<typeof createClient>,
  userId: string
): Promise<ProfileRow | null> {
  const { data, error } = await supabaseUser
    .from('profiles')
    .select('user_id, mobile_number, email_address')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as ProfileRow | null) ?? null;
}

async function storePasswordResetAuthorization(
  supabaseAdmin: ReturnType<typeof createClient>,
  userId: string,
  tokenHash: string
): Promise<void> {
  const authorizedUntil = new Date(
    Date.now() + RESET_AUTHORIZATION_MINUTES * 60 * 1000
  ).toISOString();

  const { error } = await supabaseAdmin
    .from('password_reset_authorizations_v2')
    .upsert(
      {
        user_id: userId,
        token_hash: tokenHash,
        authorized_until: authorizedUntil,
      },
      { onConflict: 'user_id' }
    );

  if (error) {
    throw new Error(
      'OTP verified but reset authorization storage is unavailable. Apply migration 030_secure_password_recovery.sql.'
    );
  }
}

async function consumePasswordResetAuthorization(
  supabaseAdmin: ReturnType<typeof createClient>,
  userId: string,
  tokenHash: string
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('password_reset_authorizations_v2')
    .delete()
    .eq('user_id', userId)
    .eq('token_hash', tokenHash)
    .gt('authorized_until', new Date().toISOString())
    .select('user_id');

  if (error) {
    throw new Error(error.message);
  }

  return Array.isArray(data) && data.length === 1;
}

function createResetToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function hashResetToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return json({ success: false, message: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return json(
        { success: false, message: 'Server configuration is incomplete.' },
        500
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
    const body = (await req.json()) as OtpRequestBody;
    const action = body.action;

    if (body.mode === 'adminForgotPassword') {
      if (!action || !['send', 'resend', 'verify', 'completePasswordReset'].includes(action)) {
        return json({ success: false, message: 'Invalid OTP action.' }, 400);
      }

      if (action === 'send' || action === 'resend') {
        const providerResult = await callOtpProvider(action, ADMIN_RECOVERY_PHONE);
        if (!providerResult.success) {
          return json({
            success: false,
            message: providerResult.message ?? `Failed to ${action} OTP.`,
          });
        }
        return json({
          success: true,
          message: providerResult.message ?? 'OTP sent successfully',
          expiresIn: providerResult.expiresIn ?? 300,
          maskedPhone: '+91 81238XXXXX',
        });
      }

      if (action === 'verify') {
        const otp = body.otp?.trim();
        if (!otp || !/^\d{6}$/.test(otp)) {
          return json({ success: false, message: 'Please enter a valid 6-digit OTP.' }, 400);
        }
        const providerResult = await callOtpProvider('verify', ADMIN_RECOVERY_PHONE, otp);
        if (!providerResult.success) {
          return json({
            success: false,
            message: providerResult.message ?? 'OTP verification failed.',
          });
        }
        const resetToken = createResetToken();
        const { error: storeError } = await supabaseAdmin.rpc('admin_store_password_reset', {
          p_token_hash: await hashResetToken(resetToken),
        });
        if (storeError) {
          return json({ success: false, message: 'OTP verified but password reset could not start.' }, 500);
        }
        return json({
          success: true,
          resetToken,
          message: providerResult.message ?? 'OTP verified successfully.',
        });
      }

      const resetToken = body.resetToken?.trim() ?? '';
      const newPassword = body.newPassword ?? '';
      if (!resetToken) {
        return json({ success: false, message: 'Password reset not authorized. Verify OTP first.' }, 403);
      }
      if (newPassword.length < 4) {
        return json({ success: false, message: 'New password must be at least 4 characters.' }, 400);
      }
      const { error: resetError } = await supabaseAdmin.rpc('admin_complete_password_reset', {
        p_token_hash: await hashResetToken(resetToken),
        p_new_password: newPassword,
      });
      if (resetError) {
        return json({
          success: false,
          message: resetError.message ?? 'Failed to update password.',
        }, 400);
      }
      return json({ success: true, message: 'Password updated successfully.' });
    }

    const mode = normalizeOtpMode(body.mode);

    if (
      !action ||
      ![
        'send',
        'resend',
        'verify',
        'resetPassword',
        'completePasswordReset',
      ].includes(action)
    ) {
      return json({ success: false, message: 'Invalid OTP action.' }, 400);
    }

    let profile: ProfileRow | null = null;
    let phone = '';

    if (mode === 'recovery') {
      const mobileNumber = body.mobileNumber?.trim();
      const email = body.email?.trim().toLowerCase();
      if (!mobileNumber && !email) {
        return json(
          { success: false, message: 'Enter your registered mobile number.' },
          400
        );
      }

      profile = await getRecoveryProfile(supabaseAdmin, { email, mobileNumber });
      if (!profile?.mobile_number) {
        if (action === 'send' || action === 'resend') {
          // Avoid exposing which mobile numbers have accounts.
          return json({ success: true, message: 'If the number is registered, an OTP has been sent.', expiresIn: 300 });
        }
        return json(
          {
            success: false,
            message: 'OTP could not be verified for this mobile number. Request a new code or contact support.',
          },
          404
        );
      }
      phone = normalizePhoneForOtp(profile.mobile_number);
    } else {
      const authHeader = req.headers.get('Authorization');
      if (!authHeader) {
        return json({ success: false, message: 'Unauthorized' }, 401);
      }

      const supabaseUser = createClient(supabaseUrl, supabaseAnonKey, {
        global: {
          headers: {
            Authorization: authHeader,
          },
        },
      });

      const {
        data: { user },
        error: userError,
      } = await supabaseUser.auth.getUser();

      if (userError || !user) {
        return json({ success: false, message: 'Unauthorized' }, 401);
      }

      profile = await getRegistrationProfile(supabaseUser, user.id);
      const submittedMobile = body.mobileNumber?.trim() ?? '';
      if (profile?.mobile_number) {
        phone = normalizePhoneForOtp(profile.mobile_number);
      } else if (
        (body.mode === 'registration' || body.mode === undefined) &&
        submittedMobile
      ) {
        // A new customer has no profile until OTP succeeds. Send to the number
        // they entered on the registration form.
        const digits = submittedMobile.replace(/\D/g, '');
        const local =
          digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
        if (!/^[6-9]\d{9}$/.test(local)) {
          return json(
            { success: false, message: 'Enter a valid 10-digit mobile number.' },
            400
          );
        }
        phone = normalizePhoneForOtp(local);
      } else {
        return json(
          { success: false, message: 'Registered mobile number not found.' },
          400
        );
      }
    }

    if (action === 'completePasswordReset') {
      if (mode !== 'recovery' || !profile) {
        return json(
          { success: false, message: 'Password reset is only for recovery.' },
          400
        );
      }

      const newPassword = body.newPassword;

      const passwordError = validatePasswordComplexity(newPassword ?? '');
      if (passwordError) {
        return json({ success: false, message: passwordError }, 400);
      }

      const resetToken = body.resetToken?.trim();
      if (!resetToken) {
        return json({ success: false, message: 'Password reset session expired. Verify a new OTP.' }, 403);
      }
      const authorized = await consumePasswordResetAuthorization(
        supabaseAdmin,
        profile.user_id,
        await hashResetToken(resetToken)
      );

      if (!authorized) {
        return json(
          {
            success: false,
            message:
              'Password reset not authorized. Verify OTP first or request a new code.',
          },
          403
        );
      }

      const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(
        profile.user_id,
        { password: newPassword }
      );

      if (updateError) {
        return json(
          {
            success: false,
            message: updateError.message ?? 'Failed to update password.',
          },
          500
        );
      }

      return json({
        success: true,
        message: 'Password updated successfully.',
      });
    }

    if (action === 'resetPassword') {
      if (mode !== 'recovery' || !profile) {
        return json(
          { success: false, message: 'Password reset is only for recovery.' },
          400
        );
      }

      const otp = body.otp?.trim();
      const newPassword = body.newPassword;

      if (!otp || !/^\d{6}$/.test(otp)) {
        return json(
          { success: false, message: 'Please enter a valid 6-digit OTP.' },
          400
        );
      }

      const passwordError = validatePasswordComplexity(newPassword ?? '');
      if (passwordError) {
        return json({ success: false, message: passwordError }, 400);
      }

      const providerResult = await callOtpProvider('verify', phone, otp);
      if (!providerResult.success) {
        return json({
          success: false,
          message: providerResult.message ?? 'OTP verification failed.',
        });
      }

      const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(
        profile.user_id,
        { password: newPassword }
      );

      if (updateError) {
        return json(
          {
            success: false,
            message: updateError.message ?? 'Failed to update password.',
          },
          500
        );
      }

      return json({
        success: true,
        message: 'Password updated successfully.',
      });
    }

    if (action === 'verify') {
      const otp = body.otp?.trim();
      if (!otp || !/^\d{6}$/.test(otp)) {
        return json(
          { success: false, message: 'Please enter a valid 6-digit OTP.' },
          400
        );
      }

      const providerResult = await callOtpProvider('verify', phone, otp);
      if (!providerResult.success) {
        return json({
          success: false,
          message: providerResult.message ?? 'OTP verification failed.',
        });
      }

      if (mode === 'registration' && profile) {
        const { error: updateError } = await supabaseAdmin
          .from('profiles')
          .update({
            mobile_verified: true,
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', profile.user_id);

        if (updateError) {
          return json(
            {
              success: false,
              message: 'OTP verified but profile update failed. Please try again.',
            },
            500
          );
        }
      }

      let resetToken: string | undefined;
      if (mode === 'recovery' && (body.email || body.mobileNumber)) {
        resetToken = createResetToken();
        await storePasswordResetAuthorization(
          supabaseAdmin,
          profile.user_id,
          await hashResetToken(resetToken)
        );
      }

      return json({
        success: true,
        ...(resetToken ? { resetToken } : {}),
        message:
          mode === 'recovery'
            ? providerResult.message ?? 'OTP verified successfully.'
            : providerResult.message ?? 'Mobile number verified successfully.',
      });
    }

    const providerResult = await callOtpProvider(action, phone);
    if (!providerResult.success) {
      return json({
        success: false,
        message: providerResult.message ?? `Failed to ${action} OTP.`,
      });
    }

    return json({
      success: true,
      message: providerResult.message ?? 'OTP sent successfully',
      expiresIn: providerResult.expiresIn ?? 300,
      requestId: providerResult.requestId,
      maskedPhone: maskMobileNumber(profile?.mobile_number || phone),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unexpected server error.';
    return json({ success: false, message }, 500);
  }
});
