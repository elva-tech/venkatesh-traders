import { supabase } from '../lib/supabase';
import type { PortalSettings } from '../types/admin';
import { parseRpcError } from '../utils/format';

function asNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mapSettings(row: Record<string, unknown>): PortalSettings {
  return {
    platform_name: String(row.platform_name ?? ''),
    support_email: String(row.support_email ?? ''),
    support_phone: String(row.support_phone ?? ''),
    support_address: String(row.support_address ?? ''),
    default_currency: String(row.default_currency ?? 'INR'),
    min_investment_amount: asNumber(row.min_investment_amount),
    max_investment_amount: asNumber(row.max_investment_amount),
    gateway_provider: String(row.gateway_provider ?? ''),
    merchant_id: String(row.merchant_id ?? ''),
    api_key: String(row.api_key ?? ''),
    api_secret: String(row.api_secret ?? ''),
    webhook_secret: String(row.webhook_secret ?? ''),
    api_key_masked: String(row.api_key_masked ?? ''),
    gateway_configured: Boolean(row.gateway_configured),
    max_single_transaction: asNumber(row.max_single_transaction),
    daily_transfer_limit: asNumber(row.daily_transfer_limit),
    updated_at: row.updated_at ? String(row.updated_at) : null,
  };
}

export async function getPortalSettings(): Promise<PortalSettings> {
  const [{ data, error }, addressResult] = await Promise.all([
    supabase.rpc('admin_get_portal_settings'),
    supabase.rpc('admin_get_support_address'),
  ]);
  if (error) {
    throw new Error(parseRpcError(error));
  }
  if (addressResult.error) throw new Error(parseRpcError(addressResult.error));
  return {
    ...mapSettings((data ?? {}) as Record<string, unknown>),
    support_address: String(addressResult.data ?? ''),
  };
}

export async function savePortalSettings(
  settings: Omit<PortalSettings, 'updated_at'>,
  credentials: { username: string; password: string }
): Promise<PortalSettings> {
  const { data, error } = await supabase.rpc('admin_save_portal_settings_secure', {
    p_admin_username: credentials.username,
    p_admin_password: credentials.password,
    p_platform_name: settings.platform_name,
    p_support_email: settings.support_email,
    p_support_phone: settings.support_phone,
    p_support_address: settings.support_address,
    p_default_currency: settings.default_currency,
    p_min_investment_amount: settings.min_investment_amount,
    p_max_investment_amount: settings.max_investment_amount,
    p_gateway_provider: settings.gateway_provider,
    p_merchant_id: settings.merchant_id,
    p_api_key: '',
    p_api_secret: '',
    p_max_single_transaction: settings.max_single_transaction,
    p_daily_transfer_limit: settings.daily_transfer_limit,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }

  return mapSettings((data ?? {}) as Record<string, unknown>);
}

export async function saveGatewayCredentials(input: {
  username: string;
  password: string;
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  merchantId: string;
}): Promise<{ configured: boolean; keyIdMasked: string }> {
  const { data, error } = await supabase.rpc('admin_save_razorpay_credentials', {
    p_username: input.username,
    p_password: input.password,
    p_key_id: input.keyId,
    p_key_secret: input.keySecret,
    p_webhook_secret: input.webhookSecret,
    p_merchant_id: input.merchantId,
  });
  if (error) throw new Error(parseRpcError(error));
  const row = (data ?? {}) as Record<string, unknown>;
  return {
    configured: Boolean(row.configured),
    keyIdMasked: String(row.key_id_masked ?? ''),
  };
}

export async function resetPortalSettings(credentials: { username: string; password: string }): Promise<PortalSettings> {
  const { data, error } = await supabase.rpc('admin_reset_portal_settings_secure', {
    p_admin_username: credentials.username,
    p_admin_password: credentials.password,
  });
  if (error) {
    throw new Error(parseRpcError(error));
  }
  return mapSettings((data ?? {}) as Record<string, unknown>);
}
