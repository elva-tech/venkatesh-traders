import { supabase } from '../lib/supabase';
import { AGREEMENT_CHARGES } from '../data/fundRequest';
import { HELP_SUPPORT_CONTACTS } from '../data/helpSupport';

export type InvestorPortalSettings = {
  platformName: string;
  supportEmail: string;
  supportPhone: string;
  supportAddress: string;
  minInvestmentAmount: number;
  maxInvestmentAmount: number;
};

const FALLBACK_EMAIL =
  HELP_SUPPORT_CONTACTS.find((item) => item.id === 'email')?.value ??
  'support@roxrufinancial.in';
const FALLBACK_PHONE =
  HELP_SUPPORT_CONTACTS.find((item) => item.id === 'phone')?.value ??
  '+91 98234 56781';

const FALLBACK = {
  platformName: 'Venkatesh Traders',
  supportEmail: FALLBACK_EMAIL,
  supportPhone: FALLBACK_PHONE,
  supportAddress: '',
};

export async function getInvestorPortalSettings(): Promise<InvestorPortalSettings> {
  const { data, error } = await supabase.rpc('get_investor_portal_settings');
  if (error) {
    throw new Error(
      `Could not load investment limits from Supabase: ${error.message}. ` +
        'Check that get_investor_portal_settings() is installed and executable.'
    );
  }
  if (!data || typeof data !== 'object') {
    throw new Error('Supabase returned no investor portal settings.');
  }

  const row = data as Record<string, unknown>;
  const minInvestmentAmount = Number(row.min_investment_amount);
  const maxInvestmentAmount = Number(row.max_investment_amount);
  if (
    !Number.isFinite(minInvestmentAmount) ||
    minInvestmentAmount <= 0 ||
    !Number.isFinite(maxInvestmentAmount) ||
    maxInvestmentAmount < minInvestmentAmount
  ) {
    throw new Error(
      'Supabase returned invalid investment limits. Check the minimum and maximum amounts in Admin Settings.'
    );
  }

  return {
    platformName: String(row.platform_name ?? FALLBACK.platformName),
    supportEmail: String(row.support_email ?? FALLBACK.supportEmail).trim(),
    supportPhone: String(row.support_phone ?? FALLBACK.supportPhone).trim(),
    supportAddress: String(row.support_address ?? FALLBACK.supportAddress).trim(),
    minInvestmentAmount,
    maxInvestmentAmount,
  };
}

export function formatFundLimitHint(settings: InvestorPortalSettings): string {
  const min = settings.minInvestmentAmount.toLocaleString('en-IN');
  const max = settings.maxInvestmentAmount.toLocaleString('en-IN');
  return `Minimum ₹${min} · Maximum ₹${max}. Agreement charges ₹${AGREEMENT_CHARGES.toLocaleString('en-IN')} are added separately.`;
}
