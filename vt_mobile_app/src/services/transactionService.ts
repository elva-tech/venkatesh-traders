import { supabase } from '../lib/supabase';
import { Transaction } from '../types/transaction';
import { isMissingTableError } from '../utils/supabaseErrors';
import { mapTransactionRow, TransactionRow } from '../utils/transactionFormat';

export async function getUserTransactions(userId: string): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from('transactions')
    .select(
      'id, transaction_code, transaction_type, amount, investment_plan_id, reference_id, transaction_date, source_type, source_id'
    )
    .eq('user_id', userId)
    .in('transaction_type', ['instant_credit', 'withdrawal'])
    .order('transaction_date', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false });

  if (error) {
    if (isMissingTableError(error)) {
      return [];
    }
    throw new Error(error.message);
  }

  const rows = (data ?? []) as (TransactionRow & {
    source_type: string;
    source_id: string;
  })[];
  const withdrawalIds = rows
    .filter((row) => row.transaction_type === 'withdrawal' && row.source_type === 'withdrawal')
    .map((row) => row.source_id);

  const principalByWithdrawal = new Map<string, number>();
  if (withdrawalIds.length) {
    const { data: withdrawals, error: withdrawalsError } = await supabase
      .from('withdrawals')
      .select('id, investment_id, withdrawal_amount, strategy')
      .eq('user_id', userId)
      .in('id', withdrawalIds);
    if (withdrawalsError) throw new Error(withdrawalsError.message);

    const investmentIds = [...new Set((withdrawals ?? []).map((row) => row.investment_id))];
    const principalByInvestment = new Map<string, number>();
    if (investmentIds.length) {
      const { data: investments, error: investmentsError } = await supabase
        .from('investments')
        .select('id, fund_amount')
        .eq('user_id', userId)
        .in('id', investmentIds);
      if (investmentsError) throw new Error(investmentsError.message);
      for (const investment of investments ?? []) {
        principalByInvestment.set(investment.id, Number(investment.fund_amount) || 0);
      }
    }

    for (const withdrawal of withdrawals ?? []) {
      const amount = withdrawal.strategy === 'full'
        ? principalByInvestment.get(withdrawal.investment_id) ?? 0
        : Number(withdrawal.withdrawal_amount) || 0;
      principalByWithdrawal.set(withdrawal.id, amount);
    }
  }

  return rows.map((row) => mapTransactionRow({
    ...row,
    amount: row.transaction_type === 'withdrawal'
      ? principalByWithdrawal.get(row.source_id) ?? Number(row.amount)
      : Number(row.amount),
  }));
}
