import { supabase } from '../lib/supabase';
import { parseRpcError } from '../utils/format';

export type ActiveInvestmentOption = {
  id: string;
  code: string;
  name: string;
  fund_amount: number;
  current_value: number;
  bank_account_id: string;
  bank_name: string;
  account_number: string;
};

export async function listActiveInvestmentsForCustomer(userId: string, username: string, password: string): Promise<ActiveInvestmentOption[]> {
  const { data, error } = await supabase.rpc('admin_list_active_investments', {
    p_user_id: userId,
    p_admin_username: username,
    p_admin_password: password,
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
      current_value: Number(row.current_value ?? row.fund_amount ?? 0),
      bank_account_id: String(row.bank_account_id ?? ''),
      bank_name: String(row.bank_name ?? ''),
      account_number: String(row.account_number ?? ''),
    };
  });
}

export async function createAdminWithdrawal(input: {
  username: string;
  password: string;
  userId: string;
  investmentId: string;
  strategy: 'full' | 'partial';
  amount: number;
}) {
  const { data, error } = await supabase.rpc('admin_create_withdrawal', {
    p_admin_username: input.username,
    p_admin_password: input.password,
    p_user_id: input.userId,
    p_investment_id: input.investmentId,
    p_strategy: input.strategy,
    p_withdrawal_amount: input.amount,
  });
  if (error) throw new Error(parseRpcError(error));
  return (data ?? {}) as Record<string, unknown>;
}
