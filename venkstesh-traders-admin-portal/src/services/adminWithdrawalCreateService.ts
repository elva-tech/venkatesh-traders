import { readPortalSession } from './authService';
import { supabase } from '../lib/supabase';
import { parseRpcError } from '../utils/format';

export type ActiveInvestmentOption = {
  id: string;
  code: string;
  name: string;
  fund_amount: number;
  invested_date: string | null;
  available_principal: number;
  bank_account_id: string;
  bank_name: string;
  account_number: string;
};

function portalToken(): string {
  const token = readPortalSession()?.token;
  if (!token) throw new Error('Sign in again to create a withdrawal request.');
  return token;
}

export async function listActiveInvestmentsForCustomer(userId: string): Promise<ActiveInvestmentOption[]> {
  const { data, error } = await supabase.rpc('admin_list_active_investments', {
    p_token: portalToken(),
    p_user_id: userId,
  });
  if (error) throw new Error(parseRpcError(error));
  if (!Array.isArray(data)) return [];
  return data.map((value) => {
    const row = value as Record<string, unknown>;
    return {
      id: String(row.id ?? ''),
      code: String(row.code ?? ''),
      name: String(row.name ?? 'Investment'),
      fund_amount: Number(row.fund_amount ?? 0),
      invested_date: row.invested_date ? String(row.invested_date).slice(0, 10) : null,
      available_principal: Number(row.available_principal ?? row.fund_amount ?? 0),
      bank_account_id: String(row.bank_account_id ?? ''),
      bank_name: String(row.bank_name ?? ''),
      account_number: String(row.account_number ?? ''),
    };
  });
}

export async function createAdminWithdrawal(input: {
  userId: string;
  investmentId: string;
  strategy: 'full' | 'partial';
  amount: number;
  requestedOn: string;
}) {
  const { data, error } = await supabase.rpc('admin_create_withdrawal', {
    p_token: portalToken(),
    p_user_id: input.userId,
    p_investment_id: input.investmentId,
    p_strategy: input.strategy,
    p_withdrawal_amount: input.amount,
    p_requested_on: input.requestedOn,
  });
  if (error) throw new Error(parseRpcError(error));
  return (data ?? {}) as Record<string, unknown>;
}
