-- Referral commission is monthly while the referred investment stays open.
-- The first credit is the next month's payout day. Later credits repeat on
-- that day until today for an active investment, or until the paid withdrawal
-- date for a closed investment. Stored referral_rewards rows stay one row per
-- investment; this history expands them for display.

CREATE OR REPLACE FUNCTION public.referral_monthly_earnings(p_referrer_user_id UUID)
RETURNS TABLE (
  reward_id UUID,
  referred_user_id UUID,
  investment_id UUID,
  referred_name TEXT,
  investment_code TEXT,
  capital_amount NUMERIC,
  referral_rate NUMERIC,
  tds_rate NUMERIC,
  gross_bonus NUMERIC,
  tds_amount NUMERIC,
  net_bonus NUMERIC,
  referral_code TEXT,
  investment_date DATE,
  credited_on DATE,
  period_index INTEGER,
  reward_status TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (timezone('Asia/Kolkata', now()))::DATE;
BEGIN
  IF p_referrer_user_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH rewards AS (
    SELECT
      rr.id AS reward_id,
      rr.referred_user_id,
      rr.investment_id,
      COALESCE(NULLIF(btrim(p.full_name), ''), 'Referred customer') AS referred_name,
      i.code AS investment_code,
      rr.capital_amount,
      rr.referral_rate,
      rr.tds_rate,
      rr.net_bonus AS stored_net,
      rr.referral_code,
      rr.status AS reward_status,
      rr.created_at,
      i.invested_date,
      i.status AS investment_status,
      ROUND(rr.capital_amount * rr.referral_rate, 2) AS monthly_gross,
      ROUND(ROUND(rr.capital_amount * rr.referral_rate, 2) * rr.tds_rate, 2) AS monthly_tds,
      public.referral_commission_credit_date(i.invested_date, i.payout_day) AS first_credit,
      CASE
        WHEN i.payout_day = ANY (ARRAY[1, 5, 10, 15, 20, 25]) THEN i.payout_day
        ELSE public.investment_cycle_day(i.invested_date)
      END AS cycle_day,
      (
        SELECT t.transaction_date
        FROM public.withdrawals w
        JOIN public.transactions t
          ON t.source_type = 'withdrawal'
         AND t.source_id = w.id
        WHERE w.investment_id = i.id
          AND w.status = 'Paid'
          AND t.transaction_date IS NOT NULL
        ORDER BY t.transaction_date DESC
        LIMIT 1
      ) AS paid_on
    FROM public.referral_rewards rr
    JOIN public.profiles p ON p.user_id = rr.referred_user_id
    JOIN public.investments i ON i.id = rr.investment_id
    WHERE rr.referrer_user_id = p_referrer_user_id
      AND i.invested_date IS NOT NULL
  ),
  bounds AS (
    SELECT
      r.*,
      (r.monthly_gross - r.monthly_tds) AS monthly_net,
      CASE
        WHEN r.investment_status = 'Active' THEN v_today
        WHEN r.paid_on IS NOT NULL THEN r.paid_on
        ELSE NULL
      END AS through_date
    FROM rewards r
  ),
  limited AS (
    SELECT
      b.*,
      CASE
        WHEN b.through_date IS NULL AND b.monthly_net > 0
          THEN GREATEST(1, ROUND(b.stored_net / b.monthly_net)::INTEGER)
        WHEN b.through_date IS NULL THEN 1
        ELSE 240
      END AS max_periods
    FROM bounds b
    WHERE b.first_credit IS NOT NULL
      AND b.cycle_day = ANY (ARRAY[1, 5, 10, 15, 20, 25])
  )
  SELECT
    l.reward_id,
    l.referred_user_id,
    l.investment_id,
    l.referred_name,
    l.investment_code,
    l.capital_amount,
    l.referral_rate,
    l.tds_rate,
    l.monthly_gross,
    l.monthly_tds,
    l.monthly_net,
    l.referral_code,
    l.invested_date,
    public.admin_pay_date_for_cycle(
      (date_trunc('month', l.first_credit) + make_interval(months => gs.period_index - 1))::DATE,
      l.cycle_day
    ),
    gs.period_index,
    l.reward_status,
    l.created_at
  FROM limited l
  CROSS JOIN LATERAL generate_series(1, l.max_periods) AS gs(period_index)
  WHERE public.admin_pay_date_for_cycle(
          (date_trunc('month', l.first_credit) + make_interval(months => gs.period_index - 1))::DATE,
          l.cycle_day
        ) <= COALESCE(l.through_date, DATE '9999-12-31')
    AND (
      l.through_date IS NOT NULL
      OR gs.period_index <= l.max_periods
    );
END;
$$;

REVOKE ALL ON FUNCTION public.referral_monthly_earnings(UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.get_my_referral_stats()
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_total_referrals BIGINT;
  v_total_earnings NUMERIC(15, 2);
  v_pending_earnings NUMERIC(15, 2);
  v_referral_rate NUMERIC(8, 6);
  v_tds_rate NUMERIC(8, 6);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  PERFORM public.ensure_user_referral_code(v_user_id);

  SELECT referral_rate, tds_rate
  INTO v_referral_rate, v_tds_rate
  FROM public.referral_settings
  WHERE id = 1;

  SELECT COUNT(DISTINCT referred_user_id)::BIGINT
  INTO v_total_referrals
  FROM public.referral_rewards
  WHERE referrer_user_id = v_user_id;

  SELECT COALESCE(SUM(net_bonus), 0)
  INTO v_total_earnings
  FROM public.referral_monthly_earnings(v_user_id);

  SELECT COALESCE(
    SUM(
      ROUND(
        i.fund_amount * v_referral_rate * (1 - v_tds_rate),
        2
      )
    ),
    0
  )
  INTO v_pending_earnings
  FROM public.investments i
  WHERE i.referrer_user_id = v_user_id
    AND i.status = 'Pending'
    AND NOT EXISTS (
      SELECT 1
      FROM public.referral_rewards rr
      WHERE rr.investment_id = i.id
    );

  RETURN json_build_object(
    'total_referrals', v_total_referrals,
    'total_earnings', v_total_earnings,
    'pending_earnings', v_pending_earnings,
    'referral_rate', v_referral_rate,
    'tds_rate', v_tds_rate
  );
END;
$$;

DROP FUNCTION IF EXISTS public.get_my_referral_history();

CREATE FUNCTION public.get_my_referral_history()
RETURNS TABLE (
  id UUID,
  referred_user_id UUID,
  investment_id UUID,
  referred_name TEXT,
  investment_code TEXT,
  capital_amount NUMERIC,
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
    m.net_bonus,
    m.referral_code,
    m.created_at,
    m.investment_date,
    m.credited_on,
    m.period_index
  FROM public.referral_monthly_earnings(auth.uid()) m
  ORDER BY m.credited_on DESC, m.investment_date DESC, m.investment_code;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_referral_history() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_referral_history() TO authenticated;
REVOKE ALL ON FUNCTION public.get_my_referral_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_referral_stats() TO authenticated;

NOTIFY pgrst, 'reload schema';
