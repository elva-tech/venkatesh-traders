-- Referral commission is credited on the next month's payout day.
-- The day is the same cycle the investments already use: 1, 5, 10, 15, 20, 25,
-- the first of those on or after the investment date.
-- 12 Aug 2025 falls on the 15th cycle, so the commission date is 15 Sep 2025.

CREATE OR REPLACE FUNCTION public.referral_commission_credit_date(
  p_invested_date DATE,
  p_payout_day INTEGER
)
RETURNS DATE
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_cycle INTEGER;
  v_next_month DATE;
BEGIN
  IF p_invested_date IS NULL THEN
    RETURN NULL;
  END IF;

  v_cycle := CASE
    WHEN p_payout_day = ANY (ARRAY[1, 5, 10, 15, 20, 25]) THEN p_payout_day
    ELSE public.investment_cycle_day(p_invested_date)
  END;

  v_next_month := (date_trunc('month', p_invested_date) + INTERVAL '1 month')::DATE;
  RETURN public.admin_pay_date_for_cycle(v_next_month, v_cycle);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_referrals(
  p_limit INTEGER DEFAULT 10,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
  v_offset INTEGER := GREATEST(0, COALESCE(p_offset, 0));
  v_settings RECORD;
  v_kpis JSON;
  v_rows JSON;
  v_total BIGINT;
BEGIN
  SELECT referral_rate, tds_rate
  INTO v_settings
  FROM public.referral_settings
  WHERE id = 1;

  SELECT json_build_object(
    'totalReferrals', (SELECT COUNT(DISTINCT referred_user_id) FROM public.referral_rewards),
    'grossCommission', (SELECT COALESCE(SUM(gross_bonus), 0) FROM public.referral_rewards),
    'tdsAmount', (SELECT COALESCE(SUM(tds_amount), 0) FROM public.referral_rewards),
    'netCommission', (SELECT COALESCE(SUM(net_bonus), 0) FROM public.referral_rewards)
  )
  INTO v_kpis;

  SELECT COUNT(*) INTO v_total FROM public.referral_rewards;

  SELECT COALESCE(json_agg(row_json ORDER BY credited_on DESC, created_at DESC), '[]'::JSON)
  INTO v_rows
  FROM (
    SELECT
      json_build_object(
        'id', rr.id,
        'status', rr.status,
        'referrer_user_id', rr.referrer_user_id,
        'referred_user_id', rr.referred_user_id,
        'referrer_name', COALESCE(ref.full_name, 'Referrer'),
        'referred_name', COALESCE(cust.full_name, 'Referred customer'),
        'investment_id', rr.investment_id,
        'investment_code', i.code,
        'referral_code', rr.referral_code,
        'capital_amount', rr.capital_amount,
        'referral_rate', rr.referral_rate,
        'gross_bonus', rr.gross_bonus,
        'tds_rate', rr.tds_rate,
        'tds_amount', rr.tds_amount,
        'net_bonus', rr.net_bonus,
        'lifetime_paid_net', COALESCE((
          SELECT SUM(x.net_bonus)
          FROM public.referral_rewards x
          WHERE x.referrer_user_id = rr.referrer_user_id
            AND x.status = 'Paid'
        ), 0),
        'created_at', rr.created_at,
        'credited_on', public.referral_commission_credit_date(
          COALESCE(i.invested_date, (rr.created_at AT TIME ZONE 'Asia/Kolkata')::DATE),
          i.payout_day
        )
      ) AS row_json,
      rr.created_at,
      public.referral_commission_credit_date(
        COALESCE(i.invested_date, (rr.created_at AT TIME ZONE 'Asia/Kolkata')::DATE),
        i.payout_day
      ) AS credited_on
    FROM public.referral_rewards rr
    LEFT JOIN public.profiles ref ON ref.user_id = rr.referrer_user_id
    LEFT JOIN public.profiles cust ON cust.user_id = rr.referred_user_id
    LEFT JOIN public.investments i ON i.id = rr.investment_id
    ORDER BY credited_on DESC, rr.created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  ) paged;

  RETURN json_build_object(
    'settings', json_build_object(
      'referral_rate', COALESCE(v_settings.referral_rate, 0.01),
      'tds_rate', COALESCE(v_settings.tds_rate, 0.02)
    ),
    'kpis', v_kpis,
    'rows', v_rows,
    'total', COALESCE(v_total, 0),
    'limit', v_limit,
    'offset', v_offset
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_referrals(INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_referrals(INTEGER, INTEGER) TO anon, authenticated;
