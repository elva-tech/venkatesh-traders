import { supabase } from '../lib/supabase';
import type { AgreementListFilter, AgreementListResult, AgreementListRow } from '../types/admin';
import { sortByDateDesc } from '../utils/dateOrder';
import { parseRpcError } from '../utils/format';

function asNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function asText(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

function asStatus(value: unknown): AgreementListRow['agreement_status'] {
  if (value === 'expired' || value === 'closed') return value;
  return 'running';
}

function mapRow(row: Record<string, unknown>): AgreementListRow {
  return {
    id: String(row.id ?? ''),
    user_id: String(row.user_id ?? ''),
    investment_code: asText(row.investment_code),
    plan_name: String(row.plan_name ?? 'Investment'),
    investment_status: String(row.investment_status ?? ''),
    agreement_status: asStatus(row.agreement_status),
    customer_name: String(row.customer_name ?? ''),
    customer_id: asText(row.customer_id),
    mobile_number: asText(row.mobile_number),
    email_address: asText(row.email_address),
    address: asText(row.address),
    fund_amount: asNumber(row.fund_amount),
    interest_rate: asNumber(row.interest_rate),
    tds_percent: asNumber(row.tds_percent),
    invested_date: String(row.invested_date ?? ''),
    agreement_end: String(row.agreement_end ?? ''),
    renewal_in_days: asNumber(row.renewal_in_days),
    renewed: Boolean(row.renewed),
    renewal_id: asText(row.renewal_id),
    renewal_status: asText(row.renewal_status),
    renewal_requested_on: asText(row.renewal_requested_on),
    renewal_start_date: asText(row.renewal_start_date),
    renewal_agreement_id: asText(row.renewal_agreement_id),
    original_agreement_id: asText(row.original_agreement_id),
    branch: asText(row.branch),
    agreement_date: asText(row.agreement_date),
    period_from: asText(row.period_from),
    period_to: asText(row.period_to),
    cheque_no: asText(row.cheque_no),
    cheque_bank_name: asText(row.cheque_bank_name),
    bank_name: asText(row.bank_name),
    account_number: asText(row.account_number),
    ifsc_code: asText(row.ifsc_code),
    nominee_name: asText(row.nominee_name),
    nominee_relationship: asText(row.nominee_relationship),
  };
}

export async function listAgreements(params: {
  filter: AgreementListFilter;
  search: string;
  page: number;
  pageSize: number;
}): Promise<AgreementListResult> {
  const { data, error } = await supabase.rpc('admin_list_agreements', {
    p_filter: params.filter,
    p_search: params.search.trim() || null,
    p_limit: params.pageSize,
    p_offset: (params.page - 1) * params.pageSize,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }

  const payload = (data ?? {}) as Record<string, unknown>;
  return {
    rows: sortByDateDesc(
      Array.isArray(payload.rows)
        ? payload.rows.map((row) => mapRow(row as Record<string, unknown>))
        : [],
      (row) => row.invested_date
    ),
    total: asNumber(payload.total),
    limit: asNumber(payload.limit) || params.pageSize,
    offset: asNumber(payload.offset),
  };
}
