-- Current-month new funds for the admin dashboard, and date lists earliest to oldest.
-- Lookups that pick the latest renewal or latest paid transaction stay newest-first.

CREATE OR REPLACE FUNCTION public.admin_get_dashboard(p_months INTEGER DEFAULT 6)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := public.admin_ist_today();
  v_year_start DATE;
  v_week_start DATE;
  v_months INTEGER;
  v_wealth NUMERIC(15, 2);
  v_invested NUMERIC(15, 2);
  v_active_count BIGINT;
  v_active_week BIGINT;
  v_interest_ytd NUMERIC(15, 2);
  v_tds_ytd NUMERIC(15, 2);
  v_withdrawals NUMERIC(15, 2);
  v_total_customers BIGINT;
  v_new_regs BIGINT;
  v_pending_inv BIGINT;
  v_pending_wd BIGINT;
  v_new_funds NUMERIC(15, 2);
  v_new_fund_count BIGINT;
  v_wealth_series JSON;
  v_flow_series JSON;
  v_month_start DATE;
  v_this_month DATE;
  v_next_month DATE;
BEGIN
  v_months := GREATEST(1, LEAST(COALESCE(p_months, 6), 24));
  v_year_start := date_trunc('year', v_today)::DATE;
  v_week_start := v_today - 6;
  v_this_month := date_trunc('month', v_today)::DATE;
  v_next_month := (v_this_month + INTERVAL '1 month')::DATE;

  SELECT
    COALESCE(SUM(i.fund_amount + COALESCE(i.total_earnings, 0)), 0),
    COALESCE(SUM(i.fund_amount), 0),
    COUNT(*)
  INTO v_wealth, v_invested, v_active_count
  FROM public.investments i
  WHERE i.status = 'Active';

  SELECT COUNT(*)
  INTO v_active_week
  FROM public.investments i
  WHERE i.status = 'Active'
    AND i.invested_date IS NOT NULL
    AND i.invested_date >= v_week_start;

  SELECT
    COALESCE(SUM(i.fund_amount), 0),
    COUNT(*)
  INTO v_new_funds, v_new_fund_count
  FROM public.investments i
  WHERE i.status IN ('Active', 'Closed')
    AND i.invested_date IS NOT NULL
    AND i.invested_date >= v_this_month
    AND i.invested_date < v_next_month;

  SELECT
    COALESCE(SUM(public.admin_monthly_net(i.fund_amount, i.interest_rate, i.tds_percent)), 0),
    COALESCE(SUM(public.admin_monthly_tds(i.fund_amount, i.interest_rate, i.tds_percent)), 0)
  INTO v_interest_ytd, v_tds_ytd
  FROM public.investments i
  CROSS JOIN LATERAL generate_series(1, GREATEST(i.completed_interest_periods, 0)) AS period_no
  WHERE i.invested_date IS NOT NULL
    AND i.completed_interest_periods > 0
    AND (i.invested_date + (period_no * 30)) >= v_year_start
    AND (i.invested_date + (period_no * 30)) <= v_today;

  SELECT COALESCE(SUM(COALESCE(w.net_payout, w.withdrawal_amount)), 0)
  INTO v_withdrawals
  FROM public.withdrawals w
  WHERE w.status = 'Paid';

  SELECT COUNT(*)
  INTO v_total_customers
  FROM public.customers;

  SELECT COUNT(*)
  INTO v_new_regs
  FROM public.profiles p
  WHERE (p.created_at AT TIME ZONE 'Asia/Kolkata')::DATE >= v_week_start;

  SELECT COUNT(*) INTO v_pending_inv
  FROM public.investments
  WHERE status = 'Pending';

  SELECT COUNT(*) INTO v_pending_wd
  FROM public.withdrawals
  WHERE status = 'Processing';

  v_month_start := date_trunc('month', v_today)::DATE - ((v_months - 1) * INTERVAL '1 month');

  SELECT COALESCE(json_agg(row_json ORDER BY month_end), '[]'::JSON)
  INTO v_wealth_series
  FROM (
    SELECT
      month_end,
      json_build_object(
        'month', to_char(month_end, 'YYYY-MM'),
        'label', to_char(month_end, 'Mon'),
        'wealth', public.admin_wealth_as_of(month_end)
      ) AS row_json
    FROM generate_series(
      v_month_start,
      date_trunc('month', v_today)::DATE,
      INTERVAL '1 month'
    ) AS month_start
    CROSS JOIN LATERAL (
      SELECT (
        (month_start + INTERVAL '1 month')::DATE - 1
      ) AS month_end
    ) bounds
  ) series;

  SELECT COALESCE(json_agg(row_json ORDER BY month_start), '[]'::JSON)
  INTO v_flow_series
  FROM (
    SELECT
      month_start,
      json_build_object(
        'month', to_char(month_start, 'YYYY-MM'),
        'label', to_char(month_start, 'Mon'),
        'inflow', COALESCE(flows.inflow, 0),
        'outflow', COALESCE(flows.outflow, 0)
      ) AS row_json
    FROM generate_series(
      v_month_start,
      date_trunc('month', v_today)::DATE,
      INTERVAL '1 month'
    ) AS month_start
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'instant_credit'), 0) AS inflow,
        COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'withdrawal'), 0) AS outflow
      FROM public.transactions t
      WHERE t.transaction_date >= month_start::DATE
        AND t.transaction_date < (month_start + INTERVAL '1 month')::DATE
    ) flows ON TRUE
  ) series;

  RETURN json_build_object(
    'kpis', json_build_object(
      'totalWealthManaged', v_wealth,
      'totalInvested', v_invested,
      'activeInvestments', v_active_count,
      'activeInvestmentsThisWeek', v_active_week,
      'interestPaidYtd', v_interest_ytd,
      'tdsDeductedYtd', v_tds_ytd,
      'totalWithdrawals', v_withdrawals,
      'totalCustomers', v_total_customers,
      'newRegistrationsThisWeek', v_new_regs,
      'pendingRequests', v_pending_inv + v_pending_wd,
      'pendingInvestments', v_pending_inv,
      'pendingWithdrawals', v_pending_wd,
      'newFundsThisMonth', v_new_funds,
      'newFundCountThisMonth', v_new_fund_count
    ),
    'wealthSeries', v_wealth_series,
    'flowSeries', v_flow_series
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_get_dashboard(INTEGER) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_referral_history()
RETURNS TABLE (
  id UUID,
  referred_user_id UUID,
  investment_id UUID,
  referred_name TEXT,
  investment_code TEXT,
  capital_amount NUMERIC,
  referral_rate NUMERIC,
  net_bonus NUMERIC,
  referral_code TEXT,
  created_at TIMESTAMPTZ,
  investment_date DATE,
  credited_on DATE,
  period_index INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  RETURN QUERY
  SELECT
    m.reward_id,
    m.referred_user_id,
    m.investment_id,
    m.referred_name,
    m.investment_code,
    m.capital_amount,
    m.referral_rate,
    m.net_bonus,
    m.referral_code,
    m.created_at,
    m.investment_date,
    m.credited_on,
    m.period_index
  FROM public.referral_monthly_earnings(auth.uid()) m
  ORDER BY m.credited_on ASC NULLS LAST, m.investment_date ASC NULLS LAST, m.investment_code;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_referral_history() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_referral_history() TO authenticated;

DO $$
DECLARE
  v_def TEXT;
  v_next TEXT;
BEGIN
  v_def := pg_get_functiondef('public.admin_customer_financial_history(uuid)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY x.requested_on DESC', 'ORDER BY x.requested_on ASC');
  v_next := replace(v_next, 'ORDER BY x.period_end DESC, x.investment_code', 'ORDER BY x.period_end ASC, x.investment_code');
  v_next := replace(v_next, 'ORDER BY x.credited_on DESC, x.referred_name, x.investment_code', 'ORDER BY x.credited_on ASC, x.referred_name, x.investment_code');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_customer_financial_history date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_get_customer_details(uuid)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY created_at DESC), ''[]''::JSON)', 'ORDER BY created_at ASC), ''[]''::JSON)');
  v_next := replace(v_next, 'ORDER BY sort_date DESC, sort_ts DESC', 'ORDER BY sort_date ASC, sort_ts ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_get_customer_details date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_get_tds_dashboard()'::regprocedure);
  v_next := replace(v_def, 'ORDER BY quarter DESC, customer_name, investment_code', 'ORDER BY quarter ASC, customer_name, investment_code');
  v_next := replace(v_next, 'ORDER BY credited_on DESC, referrer_name', 'ORDER BY credited_on ASC, referrer_name');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_get_tds_dashboard date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_active_investments(text,uuid)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY i.created_at DESC', 'ORDER BY i.invested_date ASC NULLS LAST, i.created_at ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_active_investments date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_agreements(text,text,integer,integer)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY invested_date DESC, customer_name', 'ORDER BY invested_date ASC NULLS LAST, customer_name');
  v_next := replace(v_next, 'ORDER BY p.invested_date DESC, p.customer_name', 'ORDER BY p.invested_date ASC NULLS LAST, p.customer_name');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_agreements date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_customers(text,text,date,date,text,integer,integer)'::regprocedure);
  v_next := replace(
    v_def,
    'CASE WHEN p_sort = ''joined_desc'' THEN joined_at END DESC, joined_at DESC',
    'CASE WHEN p_sort = ''joined_desc'' THEN joined_at END DESC, joined_at ASC'
  );
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_customers date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_generated_reports()'::regprocedure);
  v_next := replace(v_def, 'json_agg(row_obj ORDER BY created_at DESC)', 'json_agg(row_obj ORDER BY created_at ASC)');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_generated_reports date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_investment_requests(text,text,integer,integer)'::regprocedure);
  v_next := replace(
    v_def,
    'ORDER BY created_at DESC LIMIT v_limit OFFSET v_offset',
    'ORDER BY invested_date ASC NULLS LAST, created_at ASC LIMIT v_limit OFFSET v_offset'
  );
  v_next := replace(
    v_next,
    'ORDER BY p.created_at DESC',
    'ORDER BY p.invested_date ASC NULLS LAST, p.created_at ASC'
  );
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_investment_requests date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_notifications(text,text,text,date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY f.occurred_at DESC', 'ORDER BY f.occurred_at ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_notifications date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_referrals(integer,integer)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY credited_on DESC, created_at DESC', 'ORDER BY credited_on ASC NULLS LAST, created_at ASC');
  v_next := replace(v_next, 'ORDER BY credited_on DESC, rr.created_at DESC', 'ORDER BY credited_on ASC NULLS LAST, rr.created_at ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_referrals date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_withdrawals(text,text,integer,integer)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY requested_on DESC, created_at DESC', 'ORDER BY requested_on ASC, created_at ASC');
  v_next := replace(v_next, 'ORDER BY p.requested_on DESC, p.created_at DESC', 'ORDER BY p.requested_on ASC, p.created_at ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_withdrawals date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_interest(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY period_end DESC, customer_name', 'ORDER BY period_end ASC, customer_name');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_interest date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_investments(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY created_at DESC', 'ORDER BY created_at ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_investments date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_referrals(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY created_at DESC', 'ORDER BY created_at ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_referrals date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_tds(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY period_end DESC', 'ORDER BY period_end ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_tds date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_withdrawals(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY requested_on DESC', 'ORDER BY requested_on ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_withdrawals date order was not updated';
  END IF;
  EXECUTE v_next;
END;
$$;

NOTIFY pgrst, 'reload schema';
