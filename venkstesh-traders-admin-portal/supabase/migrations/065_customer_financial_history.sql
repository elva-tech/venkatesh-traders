-- Customer detail financial history and separate customer-list metrics.
-- Monthly earning rows follow the app's 30-day accrual periods. Scheduled
-- credit dates follow the 1/5/10/15/20/25/30 cycle from invested_date.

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
      SELECT t.transaction_date
      FROM public.transactions t
      WHERE t.source_type = 'withdrawal' AND t.source_id = w.id
      ORDER BY t.transaction_date DESC
      LIMIT 1
    ) paid ON TRUE
    WHERE w.user_id = p_user_id
  ) x;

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

  RETURN json_build_object('withdrawals', v_withdrawals, 'monthly_earnings', v_earnings);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_customer_financial_history(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_customer_financial_history(UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_customers(
  p_filter TEXT DEFAULT 'all',
  p_search TEXT DEFAULT NULL,
  p_join_from DATE DEFAULT NULL,
  p_join_to DATE DEFAULT NULL,
  p_sort TEXT DEFAULT 'joined_desc',
  p_limit INTEGER DEFAULT 10,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSON
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_filter TEXT := lower(COALESCE(p_filter, 'all'));
  v_search TEXT := NULLIF(trim(COALESCE(p_search, '')), '');
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
  v_offset INTEGER := GREATEST(0, COALESCE(p_offset, 0));
  v_total BIGINT;
  v_rows JSON;
BEGIN
  WITH base AS (
    SELECT c.user_id, c.customer_id, p.full_name, p.mobile_number, p.email_address,
      p.created_at AS joined_at, k.pan_number,
      COALESCE(inv.active_investments, 0) AS active_investments,
      COALESCE(inv.pending_investments, 0) AS pending_investments,
      COALESCE(inv.closed_investments, 0) AS closed_investments,
      COALESCE(inv.total_investments, 0) AS total_investments,
      COALESCE(inv.total_invested, 0) AS total_invested,
      COALESCE(wd.total_withdrawn, 0) AS total_withdrawn,
      COALESCE(inv.total_earned_interest, 0) AS total_earned_interest
    FROM public.customers c
    INNER JOIN public.profiles p ON p.user_id = c.user_id
    LEFT JOIN public.kyc_documents k ON k.user_id = c.user_id
    LEFT JOIN LATERAL (
      SELECT COUNT(*) FILTER (WHERE i.status = 'Active') AS active_investments,
        COUNT(*) FILTER (WHERE i.status = 'Pending') AS pending_investments,
        COUNT(*) FILTER (WHERE i.status = 'Closed') AS closed_investments,
        COUNT(*) AS total_investments,
        COALESCE(SUM(i.fund_amount) FILTER (WHERE i.status = 'Active'), 0) AS total_invested,
        COALESCE(SUM(i.total_earnings) FILTER (WHERE i.status IN ('Active','Closed')), 0) AS total_earned_interest
      FROM public.investments i WHERE i.user_id = c.user_id
    ) inv ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(CASE WHEN lower(COALESCE(w.strategy, 'full')) = 'full'
        THEN COALESCE(i.fund_amount, 0) ELSE COALESCE(w.withdrawal_amount, 0) END), 0) AS total_withdrawn
      FROM public.withdrawals w
      LEFT JOIN public.investments i ON i.id = w.investment_id
      WHERE w.user_id = c.user_id AND w.status = 'Paid'
    ) wd ON TRUE
    WHERE (p_join_from IS NULL OR (p.created_at AT TIME ZONE 'Asia/Kolkata')::DATE >= p_join_from)
      AND (p_join_to IS NULL OR (p.created_at AT TIME ZONE 'Asia/Kolkata')::DATE <= p_join_to)
      AND (v_search IS NULL OR p.full_name ILIKE '%' || v_search || '%'
        OR p.mobile_number ILIKE '%' || v_search || '%'
        OR p.email_address ILIKE '%' || v_search || '%'
        OR COALESCE(k.pan_number, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.customer_id, '') ILIKE '%' || v_search || '%')
  ), filtered AS (
    SELECT * FROM base WHERE CASE v_filter
      WHEN 'active' THEN active_investments > 0
      WHEN 'inactive' THEN active_investments = 0
      WHEN 'with_investments' THEN total_investments > 0
      WHEN 'no_investment' THEN total_investments = 0
      ELSE TRUE END
  ), paged AS (
    SELECT * FROM filtered
    ORDER BY CASE WHEN p_sort = 'joined_asc' THEN joined_at END ASC,
      CASE WHEN p_sort = 'joined_desc' THEN joined_at END DESC, joined_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT (SELECT COUNT(*) FROM filtered),
    COALESCE((SELECT json_agg(row_to_json(p)) FROM paged p), '[]'::JSON)
  INTO v_total, v_rows;
  RETURN json_build_object('rows', v_rows, 'total', COALESCE(v_total,0), 'limit', v_limit, 'offset', v_offset);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_customers(TEXT, TEXT, DATE, DATE, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_customers(TEXT, TEXT, DATE, DATE, TEXT, INTEGER, INTEGER) TO anon, authenticated;
