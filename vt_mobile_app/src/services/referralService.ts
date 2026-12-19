import { supabase } from '../lib/supabase';
import {
  ReferralHistoryItem,
  ReferralHistoryDisplay,
  ReferralStats,
} from '../types/referral';
import { formatInr } from '../utils/currency';

type ReferralStatsRow = {
  total_referrals: number;
  total_earnings: number;
  pending_earnings: number;
  referral_rate: number;
  tds_rate: number;
};

type ReferralHistoryRow = {
  id: string;
  referred_user_id?: string | null;
  investment_id: string | null;
  referred_name: string;
  investment_code: string | null;
  capital_amount: number;
  referral_rate: number | null;
  net_bonus: number;
  referral_code: string;
  created_at: string;
  investment_date: string | null;
  credited_on: string | null;
  period_index: number | null;
};

function mapReferralStatsRow(
  referralCode: string,
  row: ReferralStatsRow
): ReferralStats {
  return {
    referralCode,
    totalReferrals: Number(row.total_referrals ?? 0),
    totalEarnings: Number(row.total_earnings ?? 0),
    pendingEarnings: Number(row.pending_earnings ?? 0),
    referralRate: Number(row.referral_rate ?? 0.01),
    tdsRate: Number(row.tds_rate ?? 0.02),
  };
}

function mapReferralHistoryRow(row: ReferralHistoryRow): ReferralHistoryItem {
  return {
    id: row.id,
    referredUserId: row.referred_user_id ?? null,
    investmentId: row.investment_id ?? null,
    referredName: row.referred_name?.trim() || 'Referred user',
    investmentCode: row.investment_code?.trim() || '—',
    capitalAmount: Number(row.capital_amount),
    referralRate: Number(row.referral_rate) || 0,
    netBonus: Number(row.net_bonus),
    referralCode: row.referral_code,
    createdAt: row.created_at,
    investmentDate: row.investment_date ?? null,
    creditedOn: row.credited_on ?? null,
    periodIndex: Number(row.period_index) || 0,
  };
}

function parseDateOnly(value: string): Date {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

export function normalizeReferralCodeInput(code: string): string {
  return code.trim().toLowerCase().replace(/\s/g, '');
}

const SIX_DIGIT_REFERRAL_FORMAT = /^[0-9]{6}$/;
const LEGACY_NAME_REFERRAL_FORMAT = /^[0-9]{6}[a-z0-9]+$/;
const LEGACY_REFERRAL_FORMAT = /^[a-z0-9]{8}$/i;

export function isReferralCodeFormatValid(code: string): boolean {
  const normalized = normalizeReferralCodeInput(code);
  if (!normalized) return true;
  return (
    SIX_DIGIT_REFERRAL_FORMAT.test(normalized) ||
    LEGACY_NAME_REFERRAL_FORMAT.test(normalized) ||
    LEGACY_REFERRAL_FORMAT.test(normalized)
  );
}

export async function getMyReferralCode(): Promise<string> {
  const { data, error } = await supabase.rpc('get_my_referral_code');

  if (error) {
    throw new Error(error.message);
  }

  return typeof data === 'string' ? data.trim() : '';
}

export async function validateReferralCode(code: string): Promise<boolean> {
  const normalized = normalizeReferralCodeInput(code);
  if (!normalized) {
    return true;
  }

  const { data, error } = await supabase.rpc('validate_referral_code', {
    p_code: normalized,
  });

  if (error) {
    throw new Error(error.message);
  }

  return Boolean(data);
}

export type ReferralLookupResult = {
  valid: boolean;
  referrerName: string | null;
  referralCode: string | null;
};

export async function lookupReferralCode(
  code: string
): Promise<ReferralLookupResult> {
  const normalized = normalizeReferralCodeInput(code);
  if (!normalized) {
    return { valid: true, referrerName: null, referralCode: null };
  }

  const { data, error } = await supabase.rpc('lookup_referral_code', {
    p_code: normalized,
  });

  if (error) {
    // Fallback if migration 022 not applied yet
    const ok = await validateReferralCode(normalized);
    return {
      valid: ok,
      referrerName: null,
      referralCode: ok ? normalized : null,
    };
  }

  const row = (data ?? {}) as {
    valid?: boolean;
    referrer_name?: string | null;
    referral_code?: string | null;
  };

  return {
    valid: Boolean(row.valid),
    referrerName: row.referrer_name?.trim() || null,
    referralCode: row.referral_code?.trim() || null,
  };
}

export type ReferralCodeValidationResult = {
  valid: boolean;
  errorMessage?: string;
  referrerName?: string | null;
};

export async function validateReferralCodeForSubmit(
  code: string
): Promise<ReferralCodeValidationResult> {
  const normalized = normalizeReferralCodeInput(code);
  if (!normalized) {
    return { valid: true };
  }

  if (!isReferralCodeFormatValid(normalized)) {
    return {
      valid: false,
      errorMessage: 'Please enter a valid referral code or leave it blank.',
    };
  }

  const ownCode = await getMyReferralCode();
  if (
    ownCode &&
    normalizeReferralCodeInput(ownCode) === normalized
  ) {
    return {
      valid: false,
      errorMessage: 'You cannot use your own referral code.',
    };
  }

  const lookup = await lookupReferralCode(normalized);
  if (!lookup.valid) {
    return {
      valid: false,
      errorMessage: 'Please enter a valid referral code or leave it blank.',
    };
  }

  return { valid: true, referrerName: lookup.referrerName };
}

export async function getReferralStats(): Promise<ReferralStats> {
  const [codeResult, statsResult] = await Promise.all([
    supabase.rpc('get_my_referral_code'),
    supabase.rpc('get_my_referral_stats'),
  ]);

  if (codeResult.error) {
    throw new Error(codeResult.error.message);
  }

  if (statsResult.error) {
    throw new Error(statsResult.error.message);
  }

  const referralCode =
    typeof codeResult.data === 'string' ? codeResult.data.trim() : '';

  const stats = (statsResult.data ?? {}) as ReferralStatsRow;
  return mapReferralStatsRow(referralCode, stats);
}

export async function getReferralHistory(): Promise<ReferralHistoryItem[]> {
  const { data, error } = await supabase.rpc('get_my_referral_history');

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).map((row) =>
    mapReferralHistoryRow(row as ReferralHistoryRow)
  );
}

/** Alias used by referral UI screens. */
export const getReferralRewards = getReferralHistory;

export function formatReferralPercent(rate: number): string {
  const percent = Math.round((Number(rate) || 0) * 10000) / 100;
  return Number.isInteger(percent) ? `${percent}%` : `${percent.toFixed(2)}%`;
}

export function formatReferralHistoryDate(isoDate: string): string {
  const date = isoDate.length <= 10 ? parseDateOnly(isoDate) : new Date(isoDate);
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const day = date.getDate().toString().padStart(2, '0');
  return `${day} ${months[date.getMonth()]} ${date.getFullYear()}`;
}

export function formatReferralStatsForDisplay(stats: ReferralStats) {
  const creditedUsers = stats.totalReferrals;

  return {
    totalReferralsLabel:
      stats.totalReferrals === 1
        ? '1 User'
        : `${stats.totalReferrals} Users`,
    totalReferralsFooter:
      creditedUsers === 0
        ? 'No credited referrals yet'
        : `${creditedUsers} credited referral${creditedUsers === 1 ? '' : 's'}`,
    totalEarningsLabel: formatInr(stats.totalEarnings),
    totalEarningsFooter: 'Earned directly',
    pendingLabel: formatInr(stats.pendingEarnings),
    pendingFooter:
      stats.pendingEarnings > 0 ? 'Processing' : 'No pending earnings',
  };
}

function referralSortTime(item: ReferralHistoryItem): number {
  const raw = item.creditedOn || item.investmentDate || item.createdAt;
  const time = raw.length <= 10 ? parseDateOnly(raw).getTime() : Date.parse(raw);
  return Number.isFinite(time) ? time : 0;
}

export function formatReferralHistoryForDisplay(
  items: ReferralHistoryItem[]
): ReferralHistoryDisplay[] {
  const customers = new Map<string, {
    id: string;
    name: string;
    total: number;
    latest: number;
    months: Map<string, {
      label: string;
      total: number;
      investments: Array<ReferralHistoryDisplay['months'][number]['investments'][number] & { sortTime: number }>;
    }>;
  }>();

  for (const item of items) {
    const customerKey = item.referredUserId || item.referredName.trim().toLowerCase();
    const sortTime = referralSortTime(item);
    let customer = customers.get(customerKey);
    if (!customer) {
      customer = { id: customerKey, name: item.referredName, total: 0, latest: sortTime, months: new Map() };
      customers.set(customerKey, customer);
    }
    customer.latest = Math.max(customer.latest, sortTime);

    const creditedDate = item.creditedOn
      ? parseDateOnly(item.creditedOn)
      : item.investmentDate
        ? parseDateOnly(item.investmentDate)
        : new Date(item.createdAt);
    const monthKey = `${creditedDate.getFullYear()}-${String(creditedDate.getMonth() + 1).padStart(2, '0')}`;
    let month = customer.months.get(monthKey);
    if (!month) {
      month = {
        label: creditedDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
        total: 0,
        investments: [],
      };
      customer.months.set(monthKey, month);
    }
    const reward = Number(item.netBonus) || 0;
    customer.total += reward;
    month.total += reward;
    month.investments.push({
      id: `${item.id}:${item.creditedOn || item.periodIndex}`,
      code: item.investmentCode || 'Investment',
      date: item.investmentDate ? formatReferralHistoryDate(item.investmentDate) : 'Date unavailable',
      credited: item.creditedOn ? formatReferralHistoryDate(item.creditedOn) : '',
      principal: formatInr(item.capitalAmount),
      referralRate: formatReferralPercent(item.referralRate),
      reward: `+ ${formatInr(reward)}`,
      sortTime,
    });
  }

  return [...customers.values()]
    .sort((left, right) => right.latest - left.latest || left.name.localeCompare(right.name))
    .map((customer) => ({
      id: customer.id,
      name: customer.name,
      totalAmount: formatInr(customer.total),
      months: [...customer.months.entries()]
        .sort(([left], [right]) => right.localeCompare(left))
        .map(([id, month]) => ({
          id,
          label: month.label,
          totalAmount: formatInr(month.total),
          investments: [...month.investments]
            .sort((left, right) => right.sortTime - left.sortTime)
            .map(({ sortTime: _sortTime, ...investment }) => investment),
        })),
    }));
}
