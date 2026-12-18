import { supabase } from '../lib/supabase';
import { formatInr } from '../utils/currency';
import { amountToIndianWords } from '../utils/amountInWords';
import { AgreementListItem } from '../types/agreement';

const AGREEMENT_DAYS = 365;

type InvestmentRow = {
  id: string;
  code: string | null;
  request_id: string | null;
  fund_amount: number | string;
  invested_date: string | null;
  created_at: string;
  status: string;
};

function parseDateOnly(value: string): Date {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

function formatDateLabelFromDate(date: Date): string {
  return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
}

function daysUntil(endDate: Date, today = new Date()): number {
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  return Math.ceil((end.getTime() - startOfToday.getTime()) / (24 * 60 * 60 * 1000));
}

function resolveAgreementId(row: InvestmentRow): string {
  const code = row.code?.trim() ?? '';
  const fromCode = code.match(/(\d+)\s*$/);
  if (fromCode?.[1]) return String(Number(fromCode[1]));
  if (row.request_id?.trim()) return row.request_id.trim();
  return row.id.slice(0, 8).toUpperCase();
}

function mapInvestmentToAgreement(row: InvestmentRow, customerId: string): AgreementListItem {
  const fundAmount = Number(row.fund_amount) || 0;
  const startDate = parseDateOnly(row.invested_date || row.created_at);
  const endDate = addDays(startDate, AGREEMENT_DAYS);
  const days = daysUntil(endDate);
  const isExpired = days < 0;
  const isActive = !isExpired;
  return {
    id: row.id,
    agreementId: resolveAgreementId(row),
    customerId: customerId || 'CUST—',
    fundAmount,
    fundAmountLabel: formatInr(fundAmount),
    fundAmountWords: amountToIndianWords(fundAmount),
    startDateLabel: formatDateLabelFromDate(startDate),
    endDateLabel: formatDateLabelFromDate(endDate),
    daysUntilEnd: days,
    isActive,
    isExpired,
    showRenewalUpcoming: isActive && days <= 15,
    renewalInLabel: isExpired ? 'Expired' : days === 0 ? 'Today' : `${days} Day${days === 1 ? '' : 's'}`,
  };
}

export async function getUserAgreements(userId: string): Promise<AgreementListItem[]> {
  const [investmentsResult, customerResult] = await Promise.all([
    supabase.from('investments')
      .select('id, code, request_id, fund_amount, invested_date, created_at, status')
      .eq('user_id', userId).eq('status', 'Active').order('invested_date', { ascending: false }),
    supabase.from('customers').select('customer_id').eq('user_id', userId).maybeSingle(),
  ]);
  if (investmentsResult.error) throw new Error(investmentsResult.error.message);
  const customerId = !customerResult.error && customerResult.data?.customer_id
    ? String(customerResult.data.customer_id).trim() : '';
  return (investmentsResult.data ?? []).map((row) => mapInvestmentToAgreement(row as InvestmentRow, customerId));
}
