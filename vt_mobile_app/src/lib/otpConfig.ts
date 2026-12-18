import Constants from 'expo-constants';

type OtpExtraConfig = {
  otpApiBaseUrl?: string;
  otpAppId?: string;
  otpApiKey?: string;
  otpBrandId?: string;
};

const extra = (Constants.expoConfig?.extra ?? {}) as OtpExtraConfig;

export function getOtpApiBaseUrl(): string {
  return extra.otpApiBaseUrl?.trim() || 'https://api.notify.elvatech.in';
}

export function getOtpAppId(): string {
  return extra.otpAppId?.trim() || 'venkatesh-traders-7955b760';
}

export function getOtpApiKey(): string {
  const key = extra.otpApiKey?.trim();
  if (!key) {
    throw new Error(
      'OTP API keys must stay server-side. Configure OTP_API_KEY in Supabase Edge Function secrets.'
    );
  }
  return key;
}

export function getOtpBrandId(): string {
  return extra.otpBrandId?.trim() || 'venkatesh-traders';
}

export function isDirectOtpConfigured(): boolean {
  return Boolean(extra.otpApiKey?.trim());
}
