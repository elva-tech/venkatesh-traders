import { supabase } from '../lib/supabase';
import { UserProfileDetails } from '../types/profile';
import { formatProfileDateOfBirth } from '../utils/profileFormat';
import { isMissingTableError } from '../utils/supabaseErrors';

type ProfileRow = {
  full_name: string;
  mobile_number: string;
  email_address: string;
  date_of_birth: string | null;
  address: string;
};

type KycRow = {
  pan_number: string;
};

export async function getProfileFullName(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data?.full_name?.trim() || null;
}

export async function getProfileFirstName(userId: string): Promise<string | null> {
  const fullName = await getProfileFullName(userId);
  if (!fullName) {
    return null;
  }
  return fullName.split(/\s+/)[0] ?? fullName;
}

export async function getMobileVerifiedStatus(userId: string): Promise<boolean | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('mobile_verified')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) {
      return null;
    }
    throw new Error(error.message);
  }

  if (!data) {
    return null;
  }

  return Boolean(data.mobile_verified);
}

export async function getProfileMobileNumber(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('mobile_number')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) {
      return null;
    }
    throw new Error(error.message);
  }

  return data?.mobile_number?.trim() || null;
}

export async function getRecoveryMobileByEmail(email: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('get_recovery_mobile_by_email', {
    p_email: email.trim().toLowerCase(),
  });

  if (error) {
    if (error.message.includes('function') && error.message.includes('does not exist')) {
      throw new Error(
        'Password recovery is unavailable. Apply migration 008_otp_recovery.sql first.'
      );
    }
    throw new Error(error.message);
  }

  return typeof data === 'string' ? data.trim() || null : null;
}

export async function markMobileVerified(): Promise<void> {
  const { error } = await supabase.rpc('mark_mobile_verified');

  if (error) {
    if (error.message.includes('function') && error.message.includes('does not exist')) {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user?.id) {
        throw new Error('Unauthorized');
      }

      const { error: updateError } = await supabase
        .from('profiles')
        .update({ mobile_verified: true })
        .eq('user_id', user.id);

      if (updateError) {
        throw new Error(updateError.message);
      }
      return;
    }
    throw new Error(error.message);
  }
}

export async function completeMpinRecovery(
  email: string,
  newMpin: string
): Promise<void> {
  const { error } = await supabase.rpc('complete_mpin_recovery', {
    p_email: email.trim().toLowerCase(),
    p_new_mpin: newMpin,
  });

  if (error) {
    if (
      error.message.includes('function') &&
      (error.message.includes('does not exist') ||
        error.message.includes('not found'))
    ) {
      throw new Error(
        'MPIN recovery is unavailable. Apply migration 023_split_mpin_and_password.sql in Supabase SQL Editor.'
      );
    }
    throw new Error(error.message);
  }
}

export type ProfileUpdateInput = {
  fullName: string;
  emailAddress: string;
  mobileNumber: string;
  panNumber: string;
  dateOfBirthIso: string | null;
  address: string;
};

export async function updateUserProfile(
  userId: string,
  input: ProfileUpdateInput
): Promise<void> {
  const fullName = input.fullName.trim();
  const emailAddress = input.emailAddress.trim().toLowerCase();
  const mobileNumber = input.mobileNumber.replace(/\D/g, '').slice(-10);
  const panNumber = input.panNumber.trim().toUpperCase();
  const address = input.address.trim();

  const { data: currentProfile, error: currentError } = await supabase
    .from('profiles')
    .select('email_address, mobile_number')
    .eq('user_id', userId)
    .maybeSingle();

  if (currentError) {
    throw new Error(currentError.message);
  }

  const currentEmail = currentProfile?.email_address?.trim().toLowerCase() || '';
  const currentMobile = (currentProfile?.mobile_number || '').replace(/\D/g, '').slice(-10);
  const emailChanged = currentEmail !== emailAddress;
  const mobileChanged = currentMobile !== mobileNumber;

  if (emailChanged || mobileChanged) {
    const { data: comboAvailable, error: comboError } = await supabase.rpc(
      'is_email_mobile_combo_available',
      {
        p_email: emailAddress,
        p_mobile: mobileNumber,
      }
    );
    if (comboError) {
      throw new Error(comboError.message);
    }
    if (comboAvailable === false) {
      throw new Error(
        'Another account already uses this email and mobile number combination.'
      );
    }
  }

  const { error: profileError } = await supabase
    .from('profiles')
    .update({
      full_name: fullName,
      email_address: emailAddress,
      mobile_number: mobileNumber,
      date_of_birth: input.dateOfBirthIso,
      address,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId);

  if (profileError) {
    const message = profileError.message.toLowerCase();
    if (message.includes('idx_profiles_email_mobile_combo') || message.includes('duplicate')) {
      throw new Error(
        'Another account already uses this email and mobile number combination.'
      );
    }
    throw new Error(profileError.message);
  }

  const { data: kyc, error: kycLookupError } = await supabase
    .from('kyc_documents')
    .select('id')
    .eq('user_id', userId)
    .maybeSingle();

  if (kycLookupError) {
    throw new Error(kycLookupError.message);
  }

  if (!kyc) {
    throw new Error('KYC details were not found for this account.');
  }

  const { error: kycError } = await supabase
    .from('kyc_documents')
    .update({ pan_number: panNumber })
    .eq('user_id', userId);

  if (kycError) {
    throw new Error(kycError.message);
  }

  if (emailChanged || mobileChanged) {
    const authUpdate: { email?: string; phone?: string } = {};
    if (emailChanged) {
      authUpdate.email = emailAddress;
    }
    if (mobileChanged) {
      authUpdate.phone = `+91${mobileNumber}`;
    }
    const { error: authError } = await supabase.auth.updateUser(authUpdate);
    if (authError) {
      throw new Error(
        `Profile details were saved, but sign-in details could not be updated: ${authError.message}`
      );
    }
  }
}

export async function getUserProfileDetails(
  userId: string,
  fallbackEmail?: string | null
): Promise<UserProfileDetails | null> {
  const [profileResult, kycResult, customerResult] = await Promise.all([
    supabase
      .from('profiles')
      .select('full_name, mobile_number, email_address, date_of_birth, address')
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from('kyc_documents')
      .select('pan_number')
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from('customers')
      .select('customer_id')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (profileResult.error) {
    if (isMissingTableError(profileResult.error)) {
      return null;
    }
    throw new Error(profileResult.error.message);
  }

  if (!profileResult.data) {
    return null;
  }

  if (kycResult.error && !isMissingTableError(kycResult.error)) {
    throw new Error(kycResult.error.message);
  }

  if (customerResult.error && !isMissingTableError(customerResult.error)) {
    throw new Error(customerResult.error.message);
  }

  const profile = profileResult.data as ProfileRow;
  const kyc = (kycResult.data as KycRow | null) ?? null;
  const emailAddress =
    profile.email_address?.trim() || fallbackEmail?.trim() || '';
  const customerId =
    !customerResult.error && customerResult.data?.customer_id
      ? String(customerResult.data.customer_id).trim() || null
      : null;

  return {
    fullName: profile.full_name.trim(),
    mobileNumber: profile.mobile_number.trim(),
    emailAddress,
    dateOfBirth: formatProfileDateOfBirth(profile.date_of_birth),
    dateOfBirthIso: profile.date_of_birth?.slice(0, 10) || null,
    address: profile.address?.trim() || '',
    panNumber: kyc?.pan_number?.trim() || null,
    customerId,
    verified: Boolean(kyc),
  };
}
