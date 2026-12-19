-- Include this customer's referral commissions in the customer-details earnings history.

CREATE OR REPLACE FUNCTION public.admin_customer_financial_history(p_user_id UUID)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_withdrawals JSON;
  v_earnings JSON;
  v_referrals JSON;
  v_total_withdrawn NUMERIC(15,2);
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required.'; END IF;

  SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.requested_on DESC), '[]'::JSON)
  INTO v_withdrawals
  FROM (
    SELECT
      w.id,
      w.investment_id,
      i.code AS investment_code,
      i.name AS plan_name,
      i.invested_date,
      COALESCE(i.fund_amount, 0) + COALESCE(partial_totals.paid_partial_principal, 0) AS investment_principal,
      w.requested_on,
      CASE
        WHEN paid.transaction_date IS NOT NULL THEN paid.transaction_date
        WHEN w.status = 'Paid' THEN w.updated_at::DATE
        ELSE NULL
      END AS withdrawal_date,
      CASE
        WHEN lower(COALESCE(w.strategy, 'full')) = 'full' THEN COALESCE(i.fund_amount, 0)
        ELSE COALESCE(w.withdrawal_amount, 0)
      END AS principal_amount,
      w.status
    FROM public.withdrawals w
    LEFT JOIN public.investments i ON i.id = w.investment_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(wp.withdrawal_amount), 0) AS paid_partial_principal
      FROM public.withdrawals wp
      WHERE wp.investment_id = i.id
        AND wp.user_id = p_user_id
        AND wp.status IN ('Approved', 'Paid')
        AND lower(COALESCE(wp.strategy, 'full')) = 'partial'
    ) partial_totals ON TRUE
    LEFT JOIN LATERAL (
      SELECT t.transaction_date
      FROM public.transactions t
      WHERE t.source_type = 'withdrawal' AND t.source_id = w.id
      ORDER BY t.transaction_date DESC
      LIMIT 1
    ) paid ON TRUE
    WHERE w.user_id = p_user_id
  ) x;

  SELECT COALESCE(SUM(CASE
    WHEN lower(COALESCE(w.strategy, 'full')) = 'full' THEN COALESCE(i.fund_amount, 0)
    ELSE COALESCE(w.withdrawal_amount, 0)
  END), 0)
  INTO v_total_withdrawn
  FROM public.withdrawals w
  LEFT JOIN public.investments i ON i.id = w.investment_id
  WHERE w.user_id = p_user_id AND w.status = 'Paid';

  SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.period_end DESC, x.investment_code), '[]'::JSON)
  INTO v_earnings
  FROM (
    SELECT
      i.id::TEXT || ':' || period_number.period_index::TEXT AS id,
      i.id AS investment_id,
      i.code AS investment_code,
      i.name AS plan_name,
      i.invested_date,
      period_number.period_index,
      period_dates.period_end,
      CASE
        WHEN scheduled.cycle_date >= period_dates.period_end THEN scheduled.cycle_date
        ELSE (date_trunc('month', period_dates.period_end)::DATE + INTERVAL '1 month')::DATE
          + (LEAST(payout.cycle_day,
              EXTRACT(DAY FROM (date_trunc('month', period_dates.period_end)::DATE + INTERVAL '2 month - 1 day'))::INTEGER) - 1)
      END::DATE AS credit_date,
      ROUND(COALESCE(i.fund_amount, 0) * COALESCE(i.interest_rate, 0), 2) AS gross_interest,
      ROUND(COALESCE(i.fund_amount, 0) * COALESCE(i.interest_rate, 0) * COALESCE(i.tds_percent, 0), 2) AS tds_amount,
      ROUND(COALESCE(i.fund_amount, 0) * COALESCE(i.interest_rate, 0), 2)
        - ROUND(COALESCE(i.fund_amount, 0) * COALESCE(i.interest_rate, 0) * COALESCE(i.tds_percent, 0), 2) AS net_payout
    FROM public.investments i
    CROSS JOIN LATERAL generate_series(1, GREATEST(COALESCE(i.completed_interest_periods, 0), 0)) AS period_number(period_index)
    CROSS JOIN LATERAL (
      SELECT (i.invested_date + (period_number.period_index * 30))::DATE AS period_end
    ) period_dates
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN COALESCE((to_jsonb(i)->>'payout_day_overridden')::BOOLEAN, FALSE)
          THEN COALESCE(i.payout_day, 1)
        WHEN EXTRACT(DAY FROM i.invested_date)::INTEGER <= 1 THEN 1
        WHEN EXTRACT(DAY FROM i.invested_date)::INTEGER <= 5 THEN 5
        WHEN EXTRACT(DAY FROM i.invested_date)::INTEGER <= 10 THEN 10
        WHEN EXTRACT(DAY FROM i.invested_date)::INTEGER <= 15 THEN 15
        WHEN EXTRACT(DAY FROM i.invested_date)::INTEGER <= 20 THEN 20
        WHEN EXTRACT(DAY FROM i.invested_date)::INTEGER <= 25 THEN 25
        ELSE 30
      END AS cycle_day
    ) payout
    CROSS JOIN LATERAL (
      SELECT make_date(
        EXTRACT(YEAR FROM period_dates.period_end)::INTEGER,
        EXTRACT(MONTH FROM period_dates.period_end)::INTEGER,
        LEAST(payout.cycle_day,
          EXTRACT(DAY FROM (date_trunc('month', period_dates.period_end) + INTERVAL '1 month - 1 day'))::INTEGER)
      ) AS cycle_date
    ) scheduled
    WHERE i.user_id = p_user_id
      AND i.status IN ('Active', 'Closed')
      AND i.invested_date IS NOT NULL
      AND COALESCE(i.completed_interest_periods, 0) > 0
  ) x;

  SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.credited_on DESC, x.referred_name), '[]'::JSON)
  INTO v_referrals
  FROM (
    SELECT
      rr.id,
      COALESCE(cust.full_name, 'Referred customer') AS referred_name,
      COALESCE(NULLIF(i.request_id, ''), i.code) AS investment_code,
      rr.capital_amount,
      rr.gross_bonus,
      rr.tds_amount,
      rr.net_bonus,
      rr.status,
      public.referral_commission_credit_date(
        COALESCE(i.invested_date, (rr.created_at AT TIME ZONE 'Asia/Kolkata')::DATE),
        i.payout_day
      ) AS credited_on
    FROM public.referral_rewards rr
    LEFT JOIN public.profiles cust ON cust.user_id = rr.referred_user_id
    LEFT JOIN public.investments i ON i.id = rr.investment_id
    WHERE rr.referrer_user_id = p_user_id
  ) x;

  RETURN json_build_object(
    'withdrawals', v_withdrawals,
    'monthly_earnings', v_earnings,
    'referral_earnings', v_referrals,
    'summary', json_build_object('total_withdrawn', COALESCE(v_total_withdrawn, 0))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_customer_financial_history(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_customer_financial_history(UUID) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
