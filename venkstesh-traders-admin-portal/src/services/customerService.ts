import { supabase } from '../lib/supabase';
import type {
  CustomerBankAccount,
  CustomerDetails,
  CustomerInvestmentRow,
  CustomerLedgerRow,
  CustomerMonthlyEarningRow,
  CustomerReferralEarningRow,
  CustomerWithdrawalRow,
  CustomerListParams,
  CustomerListResult,
  CustomerListRow,
  CustomerNominee,
  CustomerProfile,
} from '../types/admin';
import { compareDatesDesc, sortByDateAsc, sortByDateDesc } from '../utils/dateOrder';
import { parseRpcError } from '../utils/format';

function asNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mapRow(row: Record<string, unknown>): CustomerListRow {
  return {
    user_id: String(row.user_id ?? ''),
    customer_id: row.customer_id ? String(row.customer_id) : null,
    full_name: String(row.full_name ?? ''),
    mobile_number: String(row.mobile_number ?? ''),
    email_address: String(row.email_address ?? ''),
    pan_number: row.pan_number ? String(row.pan_number) : null,
    active_investments: asNumber(row.active_investments),
    pending_investments: asNumber(row.pending_investments),
    closed_investments: asNumber(row.closed_investments),
    total_investments: asNumber(row.total_investments),
    total_invested: asNumber(row.total_invested),
    total_withdrawn: asNumber(row.total_withdrawn),
    total_earned_interest: asNumber(row.total_earned_interest),
    joined_at: String(row.joined_at ?? ''),
  };
}

export async function listCustomers(
  params: CustomerListParams
): Promise<CustomerListResult> {
  const offset = (params.page - 1) * params.pageSize;

  const { data, error } = await supabase.rpc('admin_list_customers', {
    p_filter: params.filter,
    p_search: params.search.trim() || null,
    p_join_from: params.joinFrom,
    p_join_to: params.joinTo,
    p_sort: params.sort,
    p_limit: params.pageSize,
    p_offset: offset,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }

  const payload = (data ?? {}) as Record<string, unknown>;
  const mapped = Array.isArray(payload.rows)
    ? payload.rows.map((row) => mapRow(row as Record<string, unknown>))
    : [];
  const rows = params.sort === 'joined_asc'
    ? sortByDateAsc(mapped, (row) => row.joined_at)
    : sortByDateDesc(mapped, (row) => row.joined_at);

  return {
    rows,
    total: asNumber(payload.total),
    limit: asNumber(payload.limit) || params.pageSize,
    offset: asNumber(payload.offset),
  };
}

function mapProfile(row: Record<string, unknown>): CustomerProfile {
  return {
    user_id: String(row.user_id ?? ''),
    customer_id: row.customer_id ? String(row.customer_id) : null,
    full_name: String(row.full_name ?? ''),
    mobile_number: String(row.mobile_number ?? ''),
    email_address: String(row.email_address ?? ''),
    date_of_birth: String(row.date_of_birth ?? ''),
    address: String(row.address ?? ''),
    pan_number: row.pan_number ? String(row.pan_number) : null,
    aadhaar_number: row.aadhaar_number ? String(row.aadhaar_number) : null,
  };
}

function mapNominee(row: Record<string, unknown>): CustomerNominee {
  return {
    id: String(row.id ?? ''),
    nominee_name: String(row.nominee_name ?? ''),
    relationship: String(row.relationship ?? ''),
    nominee_aadhaar: row.nominee_aadhaar ? String(row.nominee_aadhaar) : null,
    nominee_pan: row.nominee_pan ? String(row.nominee_pan) : null,
    nominee_mobile: row.nominee_mobile ? String(row.nominee_mobile) : null,
  };
}

function mapBank(row: Record<string, unknown>): CustomerBankAccount {
  return {
    id: String(row.id ?? ''),
    bank_name: String(row.bank_name ?? ''),
    account_number: String(row.account_number ?? ''),
    ifsc_code: String(row.ifsc_code ?? ''),
    account_type: String(row.account_type ?? 'Savings'),
    is_primary: Boolean(row.is_primary),
    account_holder_name: String(row.account_holder_name ?? ''),
    branch_name: String(row.branch_name ?? ''),
  };
}

function mapInvestment(row: Record<string, unknown>): CustomerInvestmentRow {
  return {
    id: String(row.id ?? ''),
    code: row.code ? String(row.code) : null,
    plan_name: String(row.plan_name ?? 'Investment'),
    fund_amount: asNumber(row.fund_amount),
    status: String(row.status ?? 'Pending'),
    bank_account_id: row.bank_account_id ? String(row.bank_account_id) : null,
    created_at: String(row.created_at ?? ''),
    invested_date: row.invested_date ? String(row.invested_date) : null,
  };
}

function mapLedger(row: Record<string, unknown>): CustomerLedgerRow {
  const type = String(row.transaction_type ?? 'instant_credit');
  const status = String(row.status ?? 'Completed');

  return {
    id: String(row.id ?? ''),
    occurred_on: String(row.occurred_on ?? ''),
    transaction_type:
      type === 'withdrawal' || type === 'referral_bonus'
        ? type
        : 'instant_credit',
    amount: asNumber(row.amount),
    status: status === 'Pending' ? 'Pending' : 'Completed',
  };
}

function mapWithdrawal(row: Record<string, unknown>): CustomerWithdrawalRow {
  return {
    id: String(row.id ?? ''),
    investment_id: String(row.investment_id ?? ''),
    investment_code: row.investment_code ? String(row.investment_code) : null,
    plan_name: String(row.plan_name ?? 'Investment'),
    invested_date: row.invested_date ? String(row.invested_date) : null,
    withdrawal_date: row.withdrawal_date ? String(row.withdrawal_date) : null,
    requested_on: String(row.requested_on ?? ''),
    principal_amount: asNumber(row.principal_amount),
    investment_principal: asNumber(row.investment_principal),
    status: String(row.status ?? 'Processing'),
  };
}

function mapReferralEarning(row: Record<string, unknown>): CustomerReferralEarningRow {
  return {
    id: String(row.id ?? ''),
    referred_name: String(row.referred_name ?? 'Referred customer'),
    investment_code: row.investment_code ? String(row.investment_code) : null,
    capital_amount: asNumber(row.capital_amount),
    referral_rate: asNumber(row.referral_rate),
    gross_bonus: asNumber(row.gross_bonus),
    tds_amount: asNumber(row.tds_amount),
    net_bonus: asNumber(row.net_bonus),
    status: String(row.status ?? ''),
    credited_on: String(row.credited_on ?? ''),
  };
}

function mapMonthlyEarning(row: Record<string, unknown>): CustomerMonthlyEarningRow {
  return {
    id: String(row.id ?? ''),
    investment_id: String(row.investment_id ?? ''),
    investment_code: row.investment_code ? String(row.investment_code) : null,
    plan_name: String(row.plan_name ?? 'Investment'),
    invested_date: String(row.invested_date ?? ''),
    period_index: asNumber(row.period_index),
    period_end: String(row.period_end ?? ''),
    credit_date: String(row.credit_date ?? ''),
    gross_interest: asNumber(row.gross_interest),
    tds_amount: asNumber(row.tds_amount),
    net_payout: asNumber(row.net_payout),
  };
}

export async function getCustomerDetails(userId: string): Promise<CustomerDetails> {
  const [{ data, error }, extrasResult, financialResult] = await Promise.all([supabase.rpc('admin_get_customer_details', {
    p_user_id: userId,
  }), supabase.rpc('admin_customer_investment_extras', { p_user_id: userId }),
  supabase.rpc('admin_customer_financial_history', { p_user_id: userId })]);

  if (error) {
    throw new Error(parseRpcError(error));
  }
  if (extrasResult.error) throw new Error(parseRpcError(extrasResult.error));
  if (financialResult.error) throw new Error(parseRpcError(financialResult.error));

  const payload = (data ?? {}) as Record<string, unknown>;
  const profile = payload.profile as Record<string, unknown> | null;
  if (!profile) {
    throw new Error('Customer not found');
  }

  const summary = (payload.summary ?? {}) as Record<string, unknown>;
  const extras = (extrasResult.data ?? {}) as { invested_dates?: Record<string, string | null>; closed_plans?: number };
  const financial = (financialResult.data ?? {}) as Record<string, unknown>;
  const financialSummary = (financial.summary ?? {}) as Record<string, unknown>;

  const nominee = payload.nominee as Record<string, unknown> | null;

  return {
    profile: mapProfile(profile),
    nominee: nominee ? mapNominee(nominee) : null,
    account_active: Boolean(payload.account_active),
    summary: {
      total_invested: asNumber(summary.total_invested),
      active_plans: asNumber(summary.active_plans),
      closed_plans: asNumber(extras.closed_plans),
      returns_earned: asNumber(summary.returns_earned),
      total_withdrawn: asNumber(financialSummary.total_withdrawn),
    },
    banks: Array.isArray(payload.banks)
      ? payload.banks.map((row) => mapBank(row as Record<string, unknown>))
      : [],
    investments: Array.isArray(payload.investments)
      ? payload.investments
          .map((row) => {
            const investment = row as Record<string, unknown>;
            return mapInvestment({ ...investment, invested_date: extras.invested_dates?.[String(investment.id)] ?? null });
          })
          .sort((left, right) => compareDatesDesc(left.invested_date || left.created_at, right.invested_date || right.created_at))
      : [],
    transactions: Array.isArray(payload.transactions)
      ? payload.transactions
          .map((row) => mapLedger(row as Record<string, unknown>))
          .filter((row) => row.transaction_type === 'instant_credit' || row.transaction_type === 'withdrawal')
          .sort((left, right) => compareDatesDesc(left.occurred_on, right.occurred_on))
      : [],
    withdrawals: Array.isArray(financial.withdrawals)
      ? financial.withdrawals
          .map((row) => mapWithdrawal(row as Record<string, unknown>))
          .sort((left, right) => compareDatesDesc(left.requested_on, right.requested_on))
      : [],
    monthly_earnings: Array.isArray(financial.monthly_earnings)
      ? financial.monthly_earnings
          .map((row) => mapMonthlyEarning(row as Record<string, unknown>))
          .sort((left, right) => compareDatesDesc(left.period_end, right.period_end))
      : [],
    referral_earnings: Array.isArray(financial.referral_earnings)
      ? financial.referral_earnings
          .map((row) => mapReferralEarning(row as Record<string, unknown>))
          .sort((left, right) => compareDatesDesc(left.credited_on, right.credited_on))
      : [],
  };
}

export type UpdateCustomerProfileInput = {
  userId: string;
  fullName: string;
  email: string;
  mobile: string;
  dateOfBirth: string;
  address: string;
  panNumber: string;
  aadhaarNumber: string;
  nomineeName: string;
  nomineeRelationship: string;
  nomineeAadhaar: string;
  nomineePan: string;
  nomineeMobile: string;
};

export async function updateCustomerProfile(input: UpdateCustomerProfileInput): Promise<void> {
  const { error } = await supabase.rpc('admin_update_customer_profile', {
    p_user_id: input.userId,
    p_full_name: input.fullName,
    p_email: input.email,
    p_mobile: input.mobile,
    p_date_of_birth: input.dateOfBirth,
    p_address: input.address,
    // Legacy RPC args — ignored by the server; address is the only location field.
    p_city: null,
    p_state: null,
    p_pin_code: null,
    p_pan_number: input.panNumber || null,
    p_aadhaar_number: input.aadhaarNumber || null,
    p_nominee_name: input.nomineeName || null,
    p_nominee_relationship: input.nomineeRelationship || null,
    p_nominee_aadhaar: input.nomineeAadhaar || null,
    p_nominee_pan: input.nomineePan || null,
    p_nominee_mobile: input.nomineeMobile || null,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }
}

export type UpdateBankAccountInput = {
  userId: string;
  bankId: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  accountType: 'Savings' | 'Current';
  accountHolderName: string;
  branchName: string;
  isPrimary: boolean;
};

export async function updateBankAccount(input: UpdateBankAccountInput): Promise<void> {
  const { error } = await supabase.rpc('admin_update_bank_account', {
    p_user_id: input.userId,
    p_bank_id: input.bankId,
    p_bank_name: input.bankName,
    p_account_number: input.accountNumber,
    p_ifsc_code: input.ifscCode,
    p_account_type: input.accountType,
    p_account_holder_name: input.accountHolderName,
    p_branch_name: input.branchName,
    p_is_primary: input.isPrimary,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }
}

export type AddBankAccountInput = {
  userId: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  accountType: 'Savings' | 'Current';
  accountHolderName: string;
  branchName: string;
  isPrimary: boolean;
};

export async function addBankAccount(input: AddBankAccountInput): Promise<void> {
  const { error } = await supabase.rpc('admin_add_bank_account', {
    p_user_id: input.userId,
    p_bank_name: input.bankName,
    p_account_number: input.accountNumber,
    p_ifsc_code: input.ifscCode,
    p_account_type: input.accountType,
    p_account_holder_name: input.accountHolderName,
    p_branch_name: input.branchName,
    p_is_primary: input.isPrimary,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }
}

export async function updateInvestmentBank(
  investmentId: string,
  bankAccountId: string
): Promise<void> {
  const { error } = await supabase.rpc('admin_update_investment_bank', {
    p_investment_id: investmentId,
    p_bank_account_id: bankAccountId,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }
}

export type CreateCustomerInput = {
  fullName: string;
  email: string;
  mobile: string;
  dateOfBirth: string | null;
  customerDate: string;
  panNumber: string;
  aadhaarNumber: string;
  nomineeName: string;
  nomineeRelationship: string;
  nomineeAadhaar: string;
  nomineePan: string;
  nomineeMobile: string;
  address: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  branchName: string;
  accountType: 'Savings' | 'Current';
};

export type CreateCustomerResult = {
  ok: boolean;
  user_id: string;
  customer_id: string | null;
};

export async function createCustomer(
  input: CreateCustomerInput
): Promise<CreateCustomerResult> {
  const { data, error } = await supabase.rpc('admin_create_customer', {
    p_full_name: input.fullName,
    p_email: input.email,
    p_mobile: input.mobile,
    p_date_of_birth: input.dateOfBirth,
    p_customer_date: input.customerDate,
    p_pan_number: input.panNumber,
    p_aadhaar_number: input.aadhaarNumber,
    p_nominee_name: input.nomineeName,
    p_nominee_relationship: input.nomineeRelationship,
    p_nominee_aadhaar: input.nomineeAadhaar || null,
    p_nominee_pan: input.nomineePan || null,
    p_nominee_mobile: input.nomineeMobile || null,
    p_address: input.address,
    p_account_holder_name: input.accountHolderName,
    p_account_number: input.accountNumber,
    p_ifsc_code: input.ifscCode,
    p_branch_name: input.branchName,
    p_account_type: input.accountType,
  });

  if (error) {
    throw new Error(parseRpcError(error));
  }

  const row = (data ?? {}) as Record<string, unknown>;
  return {
    ok: Boolean(row.ok),
    user_id: String(row.user_id ?? ''),
    customer_id: row.customer_id ? String(row.customer_id) : null,
  };
}
