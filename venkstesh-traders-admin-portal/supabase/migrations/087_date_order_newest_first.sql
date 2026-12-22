-- Date lists newest to oldest.
-- Lookups that pick the latest renewal or latest paid transaction stay newest-first.
-- Nominee, bank, and dashboard chart month order stay unchanged.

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
  ORDER BY m.credited_on DESC NULLS LAST, m.investment_date DESC NULLS LAST, m.investment_code;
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
  v_next := replace(v_def, 'ORDER BY x.requested_on ASC', 'ORDER BY x.requested_on DESC');
  v_next := replace(v_next, 'ORDER BY x.period_end ASC, x.investment_code', 'ORDER BY x.period_end DESC, x.investment_code');
  v_next := replace(v_next, 'ORDER BY x.credited_on ASC, x.referred_name, x.investment_code', 'ORDER BY x.credited_on DESC, x.referred_name, x.investment_code');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_customer_financial_history date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_get_customer_details(uuid)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY created_at ASC), ''[]''::JSON)', 'ORDER BY created_at DESC), ''[]''::JSON)');
  v_next := replace(v_next, 'ORDER BY sort_date ASC, sort_ts ASC', 'ORDER BY sort_date DESC, sort_ts DESC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_get_customer_details date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_get_tds_dashboard()'::regprocedure);
  v_next := replace(v_def, 'ORDER BY quarter ASC, customer_name, investment_code', 'ORDER BY quarter DESC, customer_name, investment_code');
  v_next := replace(v_next, 'ORDER BY credited_on ASC, referrer_name', 'ORDER BY credited_on DESC, referrer_name');
  v_next := replace(v_next, 'ORDER BY quarter)', 'ORDER BY quarter DESC)');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_get_tds_dashboard date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_active_investments(text,uuid)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY i.invested_date ASC NULLS LAST, i.created_at ASC', 'ORDER BY i.invested_date DESC NULLS LAST, i.created_at DESC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_active_investments date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_agreements(text,text,integer,integer)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY invested_date ASC NULLS LAST, customer_name', 'ORDER BY invested_date DESC NULLS LAST, customer_name');
  v_next := replace(v_next, 'ORDER BY p.invested_date ASC NULLS LAST, p.customer_name', 'ORDER BY p.invested_date DESC NULLS LAST, p.customer_name');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_agreements date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_customers(text,text,date,date,text,integer,integer)'::regprocedure);
  v_next := replace(v_def, 'p_sort text DEFAULT ''joined_asc''::text', 'p_sort text DEFAULT ''joined_desc''::text');
  v_next := regexp_replace(
    v_next,
    'ORDER BY CASE WHEN p_sort = ''joined_asc'' THEN joined_at END ASC,\r?\n\s+CASE WHEN p_sort = ''joined_desc'' THEN joined_at END DESC, joined_at ASC',
    'ORDER BY CASE WHEN p_sort = ''joined_desc'' THEN joined_at END DESC, CASE WHEN p_sort = ''joined_asc'' THEN joined_at END ASC, joined_at DESC'
  );
  v_next := replace(
    v_next,
    'ORDER BY CASE WHEN p_sort = ''joined_desc'' THEN p.joined_at END DESC, p.joined_at ASC',
    'ORDER BY CASE WHEN p_sort = ''joined_asc'' THEN p.joined_at END ASC, p.joined_at DESC'
  );
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_customers date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_generated_reports()'::regprocedure);
  v_next := replace(v_def, 'json_agg(row_obj ORDER BY created_at ASC)', 'json_agg(row_obj ORDER BY created_at DESC)');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_generated_reports date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_investment_requests(text,text,integer,integer)'::regprocedure);
  v_next := replace(
    v_def,
    'ORDER BY invested_date ASC NULLS LAST, created_at ASC LIMIT v_limit OFFSET v_offset',
    'ORDER BY invested_date DESC NULLS LAST, created_at DESC LIMIT v_limit OFFSET v_offset'
  );
  v_next := replace(
    v_next,
    'ORDER BY p.invested_date ASC NULLS LAST, p.created_at ASC',
    'ORDER BY p.invested_date DESC NULLS LAST, p.created_at DESC'
  );
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_investment_requests date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_notifications(text,text,text,date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY f.occurred_at ASC', 'ORDER BY f.occurred_at DESC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_notifications date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_referrals(integer,integer)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY credited_on ASC NULLS LAST, created_at ASC', 'ORDER BY credited_on DESC NULLS LAST, created_at DESC');
  v_next := replace(v_next, 'ORDER BY credited_on ASC NULLS LAST, rr.created_at ASC', 'ORDER BY credited_on DESC NULLS LAST, rr.created_at DESC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_referrals date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_list_withdrawals(text,text,integer,integer)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY requested_on ASC, created_at ASC', 'ORDER BY requested_on DESC, created_at DESC');
  v_next := replace(v_next, 'ORDER BY p.requested_on ASC, p.created_at ASC', 'ORDER BY p.requested_on DESC, p.created_at DESC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_list_withdrawals date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_interest(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY period_end ASC, customer_name', 'ORDER BY period_end DESC, customer_name');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_interest date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_investments(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY created_at ASC', 'ORDER BY created_at DESC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_investments date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_referrals(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY created_at ASC', 'ORDER BY created_at DESC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_referrals date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_tds(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY period_end ASC', 'ORDER BY period_end DESC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_tds date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_withdrawals(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY requested_on ASC', 'ORDER BY requested_on DESC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_withdrawals date order was not updated';
  END IF;
  EXECUTE v_next;
END;
$$;

NOTIFY pgrst, 'reload schema';
