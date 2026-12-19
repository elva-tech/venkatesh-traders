import { supabase } from '../lib/supabase';
import { processUserInvestmentInterest } from './investmentInterestService';
import { formatReferralPercent } from './referralService';
import { formatInr } from '../utils/currency';
import { isMissingTableError } from '../utils/supabaseErrors';
import { MonthlyEarning } from '../types/earning';

type BankJoin = {
  id: string;
  bank_name: string | null;
  account_number: string | null;
  ifsc_code: string | null;
  account_type: string | null;
};

type InvestmentEarningRow = {
  id: string;
  name: string | null;
  code: string | null;
  request_id: string | null;
  fund_amount: number | string;
  interest_rate: number | string;
  tds_percent: number | string;
  completed_interest_periods: number | string | null;
  invested_date: string | null;
  pay_date: string | null;
  payout_day: number | string | null;
  status: string;
  bank_accounts: BankJoin | BankJoin[] | null;
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function parseDateOnly(value: string): Date {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

function addMonthsOnCycle(date: Date, months: number, payoutDay: number): Date {
  const month = date.getMonth() + months;
  const firstOfMonth = new Date(date.getFullYear(), month, 1);
  const lastDay = new Date(firstOfMonth.getFullYear(), firstOfMonth.getMonth() + 1, 0).getDate();
  return new Date(firstOfMonth.getFullYear(), firstOfMonth.getMonth(), Math.min(payoutDay, lastDay));
}

function formatDateLabel(date: Date): string {
  return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
}

function formatMonthLabel(date: Date): string {
  return date.toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
  });
}

function maskAccountNumber(accountNumber: string): string {
  const digits = accountNumber.replace(/\D/g, '');
  const last4 = digits.slice(-4) || '****';
  return `**** ${last4}`;
}

function unwrapBank(value: InvestmentEarningRow['bank_accounts']): BankJoin | null {
  if (!value) return null;
  if (Array.isArray(value)) return value[0] ?? null;
  return value;
}

function expandInvestmentPeriods(row: InvestmentEarningRow): MonthlyEarning[] {
  const periods = Math.max(0, Math.floor(Number(row.completed_interest_periods) || 0));
  if (periods <= 0 || !row.invested_date) {
    return [];
  }

  const principal = Number(row.fund_amount) || 0;
  const rate = Number(row.interest_rate) || 0;
  const tdsRate = Number(row.tds_percent) || 0;
  const gross = round2(principal * rate);
  const tds = round2(gross * tdsRate);
  const net = round2(gross - tds);
  const start = parseDateOnly(row.invested_date);
  const firstPayDate = parseDateOnly(row.pay_date || row.invested_date);
  const payoutDay = Math.min(25, Math.max(1, Number(row.payout_day) || firstPayDate.getDate()));
  const bank = unwrapBank(row.bank_accounts);
  const investmentName = (row.name ?? '').trim() || 'Investment';
  const investmentCode =
    (row.code ?? '').trim() ||
    (row.request_id ?? '').trim() ||
    row.id.slice(0, 8).toUpperCase();

  const bankName = (bank?.bank_name ?? '').trim() || '—';
  const bankMasked = bank?.account_number
    ? maskAccountNumber(bank.account_number)
    : '—';
  const bankIfsc = (bank?.ifsc_code ?? '').trim() || '—';
  const bankAccountType =
    bank?.account_type === 'Current' ? 'Current' : bank?.account_type ? 'Savings' : '—';

  const rows: MonthlyEarning[] = [];
  for (let i = 1; i <= periods; i += 1) {
    const periodEnd = addDays(start, i * 30);
    const payoutDate = addMonthsOnCycle(firstPayDate, i - 1, payoutDay);
    rows.push({
      id: `${row.id}:${i}`,
      investmentId: row.id,
      investmentName,
      investmentCode,
      periodIndex: i,
      monthLabel: formatMonthLabel(payoutDate),
      periodEndLabel: formatDateLabel(periodEnd),
      payoutDateLabel: formatDateLabel(payoutDate),
      principal,
      principalLabel: formatInr(principal),
      interestRatePercent: round2(rate * 100),
      interestEarned: gross,
      interestEarnedLabel: formatInr(gross),
      tdsDeducted: tds,
      tdsDeductedLabel: formatInr(tds),
      netPayout: net,
      netPayoutLabel: formatInr(net),
      bankName,
      bankMaskedNumber: bankMasked,
      bankIfsc,
      bankAccountType,
    });
  }

  return rows;
}

/**
 * Monthly interest credits derived from completed 30-day periods on investments.
 * Runs interest RPC first so newly due periods appear.
 */
export async function getUserMonthlyEarnings(
  userId: string
): Promise<MonthlyEarning[]> {
  try {
    await processUserInvestmentInterest(userId);
  } catch {
    // Still load existing credited periods if accrual RPC fails.
  }

  const [investmentResult, referralResult] = await Promise.all([
    supabase
    .from('investments')
    .select(
      `
      id,
      name,
      code,
      request_id,
      fund_amount,
      interest_rate,
      tds_percent,
      completed_interest_periods,
      invested_date,
      pay_date,
      payout_day,
      status,
      bank_accounts (
        id,
        bank_name,
        account_number,
        ifsc_code,
        account_type
      )
    `
    )
    .eq('user_id', userId)
    .gt('completed_interest_periods', 0)
    .order('invested_date', { ascending: false }),
    supabase.rpc('get_my_referral_history'),
  ]);

  if (investmentResult.error && !isMissingTableError(investmentResult.error)) {
    throw new Error(investmentResult.error.message);
  }
  if (referralResult.error && !isMissingTableError(referralResult.error)) {
    throw new Error(referralResult.error.message);
  }

  const rows = (investmentResult.data ?? []) as InvestmentEarningRow[];
  const expanded = rows.flatMap(expandInvestmentPeriods);
  for (const reward of referralResult.data ?? []) {
    const amount = Number(reward.net_bonus) || 0;
    const creditDate = reward.credited_on || reward.investment_date;
    if (!creditDate) continue;
    const date = parseDateOnly(String(creditDate));
    const dateLabel = formatDateLabel(date);
    const referredName = String(reward.referred_name || '').trim() || 'Referral reward';
    expanded.push({
      id: `referral:${reward.id}:${reward.credited_on || reward.period_index}`,
      kind: 'referral',
      investmentId: reward.investment_id || reward.id,
      investmentName: referredName,
      investmentCode: reward.investment_code || '—',
      periodIndex: Number(reward.period_index) || 0,
      monthLabel: formatMonthLabel(date),
      periodEndLabel: dateLabel,
      payoutDateLabel: dateLabel,
      principal: Number(reward.capital_amount) || 0,
      principalLabel: formatInr(Number(reward.capital_amount) || 0),
      interestRatePercent: 0,
      referralRateLabel: formatReferralPercent(Number(reward.referral_rate) || 0),
      interestEarned: amount,
      interestEarnedLabel: formatInr(amount),
      tdsDeducted: 0,
      tdsDeductedLabel: formatInr(0),
      netPayout: amount,
      netPayoutLabel: formatInr(amount),
      bankName: '—',
      bankMaskedNumber: '—',
      bankIfsc: '—',
      bankAccountType: '—',
    });
  }

  // Newest period first
  expanded.sort((a, b) => {
    const [ad, am, ay] = a.payoutDateLabel.split('/').map(Number);
    const [bd, bm, by] = b.payoutDateLabel.split('/').map(Number);
    const aTime = new Date(ay, (am || 1) - 1, ad || 1).getTime();
    const bTime = new Date(by, (bm || 1) - 1, bd || 1).getTime();
    return bTime - aTime;
  });

  return expanded;
}
