-- Admin can attach a referrer when creating an investment request.
-- Referral rewards created from now on accrue monthly commission from the
-- investment date, including every month already elapsed for backdated data.
-- Rewards imported earlier keep accrual_start_date NULL and their stored totals.

ALTER TABLE public.referral_rewards
  ADD COLUMN IF NOT EXISTS accrual_start_date DATE,
  ADD COLUMN IF NOT EXISTS accrual_payout_day INTEGER;

ALTER TABLE public.referral_rewards
  DROP CONSTRAINT IF EXISTS referral_rewards_accrual_payout_day_check;
ALTER TABLE public.referral_rewards
  ADD CONSTRAINT referral_rewards_accrual_payout_day_check
  CHECK (accrual_payout_day IS NULL OR accrual_payout_day = ANY (ARRAY[1, 5, 10, 15, 20, 25]));

COMMENT ON COLUMN public.referral_rewards.accrual_start_date IS
  'Original investment date for monthly-accrued rewards. NULL marks earlier imported rewards that keep their stored totals.';

-- Monthly credit dates: the payout day of every month after the investment month.
CREATE OR REPLACE FUNCTION private.referral_credit_dates(
  p_start DATE,
  p_payout_day INTEGER,
  p_through DATE
)
RETURNS TABLE (period_index INTEGER, credited_on DATE)
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT gs.n + 1, (m.first_credit + make_interval(months => gs.n))::DATE
  FROM (
    SELECT public.referral_commission_credit_date(p_start, p_payout_day) AS first_credit
  ) m
  CROSS JOIN LATERAL generate_series(
    0,
    (EXTRACT(YEAR FROM p_through)::INTEGER - EXTRACT(YEAR FROM m.first_credit)::INTEGER) * 12
      + EXTRACT(MONTH FROM p_through)::INTEGER - EXTRACT(MONTH FROM m.first_credit)::INTEGER
  ) AS gs(n)
  WHERE (m.first_credit + make_interval(months => gs.n))::DATE <= p_through;
$$;

-- One row per credited month for monthly-accrued rewards.
CREATE OR REPLACE FUNCTION private.referral_accrued_months(
  p_referrer_user_id UUID DEFAULT NULL,
  p_reward_id UUID DEFAULT NULL
)
RETURNS TABLE (
  reward_id UUID,
  referrer_user_id UUID,
  referred_user_id UUID,
  investment_id UUID,
  referral_code TEXT,
  capital_amount NUMERIC,
  referral_rate NUMERIC,
  tds_rate NUMERIC,
  gross_bonus NUMERIC,
  tds_amount NUMERIC,
  net_bonus NUMERIC,
  status TEXT,
  investment_date DATE,
  credited_on DATE,
  period_index INTEGER,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    a.id, a.referrer_user_id, a.referred_user_id, a.investment_id, a.referral_code,
    c.capital, a.referral_rate, a.tds_rate,
    c.gross, c.tds, c.gross - c.tds,
    a.status, a.accrual_start_date, d.credited_on, d.period_index, a.created_at
  FROM (
    SELECT
      rr.*,
      LEAST(
        public.kolkata_today(),
        CASE
          WHEN i.status = 'Active' THEN public.kolkata_today()
          ELSE COALESCE(
            (
              SELECT MAX(COALESCE(t.transaction_date, w.requested_on))
              FROM public.withdrawals w
              LEFT JOIN public.transactions t
                ON t.source_type = 'withdrawal' AND t.source_id = w.id
              WHERE w.investment_id = i.id
                AND w.status IN ('Approved', 'Paid')
                AND lower(COALESCE(w.strategy, 'full')) = 'full'
            ),
            (i.updated_at AT TIME ZONE 'Asia/Kolkata')::DATE
          )
        END
      ) AS through_date
    FROM public.referral_rewards rr
    JOIN public.investments i ON i.id = rr.investment_id
    WHERE rr.accrual_start_date IS NOT NULL
      AND (p_referrer_user_id IS NULL OR rr.referrer_user_id = p_referrer_user_id)
      AND (p_reward_id IS NULL OR rr.id = p_reward_id)
  ) a
  CROSS JOIN LATERAL private.referral_credit_dates(a.accrual_start_date, a.accrual_payout_day, a.through_date) d
  CROSS JOIN LATERAL (
    SELECT
      c.capital,
      ROUND(c.capital * a.referral_rate, 2) AS gross,
      ROUND(ROUND(c.capital * a.referral_rate, 2) * a.tds_rate, 2) AS tds
    FROM (
      SELECT GREATEST(
        0,
        a.capital_amount - COALESCE((
          SELECT SUM(w.withdrawal_amount)
          FROM public.withdrawals w
          LEFT JOIN public.transactions t
            ON t.source_type = 'withdrawal' AND t.source_id = w.id
          WHERE w.investment_id = a.investment_id
            AND w.status IN ('Approved', 'Paid')
            AND lower(COALESCE(w.strategy, 'full')) = 'partial'
            AND COALESCE(t.transaction_date, w.requested_on) < d.credited_on
        ), 0)
      ) AS capital
    ) c
  ) c
  WHERE c.capital > 0;
$$;

-- Dated commission entries for TDS and reports.
CREATE OR REPLACE FUNCTION private.referral_commission_entries()
RETURNS TABLE (
  entry_id TEXT,
  referrer_user_id UUID,
  referred_user_id UUID,
  investment_id UUID,
  referral_code TEXT,
  capital_amount NUMERIC,
  referral_rate NUMERIC,
  tds_rate NUMERIC,
  gross_bonus NUMERIC,
  tds_amount NUMERIC,
  net_bonus NUMERIC,
  status TEXT,
  investment_date DATE,
  credited_on DATE,
  sort_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    rr.id::TEXT, rr.referrer_user_id, rr.referred_user_id, rr.investment_id, rr.referral_code,
    rr.capital_amount, rr.referral_rate, rr.tds_rate, rr.gross_bonus, rr.tds_amount, rr.net_bonus,
    rr.status, i.invested_date, (rr.created_at AT TIME ZONE 'Asia/Kolkata')::DATE, rr.created_at
  FROM public.referral_rewards rr
  LEFT JOIN public.investments i ON i.id = rr.investment_id
  WHERE rr.accrual_start_date IS NULL
  UNION ALL
  SELECT
    m.reward_id::TEXT || ':' || m.period_index::TEXT, m.referrer_user_id, m.referred_user_id,
    m.investment_id, m.referral_code, m.capital_amount, m.referral_rate, m.tds_rate,
    m.gross_bonus, m.tds_amount, m.net_bonus, m.status, m.investment_date, m.credited_on,
    (m.credited_on::TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
  FROM private.referral_accrued_months() m;
$$;

-- One row per reward with the totals shown on the Referrals page.
CREATE OR REPLACE FUNCTION private.referral_reward_totals()
RETURNS TABLE (
  id UUID,
  referrer_user_id UUID,
  referred_user_id UUID,
  investment_id UUID,
  referral_code TEXT,
  capital_amount NUMERIC,
  referral_rate NUMERIC,
  tds_rate NUMERIC,
  gross_bonus NUMERIC,
  tds_amount NUMERIC,
  net_bonus NUMERIC,
  paid_net NUMERIC,
  status TEXT,
  created_at TIMESTAMPTZ,
  credited_on DATE,
  months_credited INTEGER,
  monthly_net NUMERIC
)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH accrued AS (
    SELECT
      m.reward_id,
      COUNT(*)::INTEGER AS months,
      SUM(m.gross_bonus) AS gross,
      SUM(m.tds_amount) AS tds,
      SUM(m.net_bonus) AS net,
      MAX(m.credited_on) AS last_credit
    FROM private.referral_accrued_months() m
    GROUP BY m.reward_id
  )
  SELECT
    rr.id, rr.referrer_user_id, rr.referred_user_id, rr.investment_id, rr.referral_code,
    rr.capital_amount, rr.referral_rate, rr.tds_rate,
    CASE WHEN rr.accrual_start_date IS NULL THEN rr.gross_bonus ELSE COALESCE(a.gross, 0) END,
    CASE WHEN rr.accrual_start_date IS NULL THEN rr.tds_amount ELSE COALESCE(a.tds, 0) END,
    CASE WHEN rr.accrual_start_date IS NULL THEN rr.net_bonus ELSE COALESCE(a.net, 0) END,
    CASE
      WHEN rr.status <> 'Paid' THEN 0
      WHEN rr.accrual_start_date IS NULL THEN rr.net_bonus
      ELSE COALESCE((
        SELECT t.amount FROM public.transactions t
        WHERE t.source_type = 'referral' AND t.source_id = rr.id
        LIMIT 1
      ), 0)
    END,
    rr.status,
    rr.created_at,
    CASE
      WHEN rr.accrual_start_date IS NULL THEN public.referral_commission_credit_date(
        COALESCE(i.invested_date, (rr.created_at AT TIME ZONE 'Asia/Kolkata')::DATE),
        i.payout_day
      )
      ELSE COALESCE(a.last_credit, public.referral_commission_credit_date(rr.accrual_start_date, rr.accrual_payout_day))
    END,
    CASE WHEN rr.accrual_start_date IS NULL THEN NULL ELSE COALESCE(a.months, 0) END,
    CASE
      WHEN rr.accrual_start_date IS NULL THEN NULL
      ELSE COALESCE((
        SELECT m.net_bonus
        FROM private.referral_accrued_months(NULL, rr.id) m
        ORDER BY m.period_index DESC
        LIMIT 1
      ), rr.net_bonus)
    END
  FROM public.referral_rewards rr
  LEFT JOIN public.investments i ON i.id = rr.investment_id
  LEFT JOIN accrued a ON a.reward_id = rr.id;
$$;

REVOKE ALL ON FUNCTION private.referral_credit_dates(DATE, INTEGER, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.referral_accrued_months(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.referral_commission_entries() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.referral_reward_totals() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_referrer_options(
  p_token TEXT,
  p_search TEXT DEFAULT NULL,
  p_exclude_user_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 50
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_search TEXT := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 50), 100));
BEGIN
  PERFORM public.admin_portal_session_username(p_token);

  RETURN COALESCE((
    SELECT json_agg(q.row_json ORDER BY q.exact_match DESC, q.full_name ASC)
    FROM (
      SELECT
        json_build_object(
          'user_id', c.user_id,
          'customer_id', c.customer_id,
          'full_name', p.full_name,
          'mobile_number', p.mobile_number,
          'referral_code', rc.referral_code
        ) AS row_json,
        p.full_name,
        COALESCE(lower(rc.referral_code) = lower(v_search) OR lower(c.customer_id) = lower(v_search), FALSE) AS exact_match
      FROM public.customers c
      JOIN public.profiles p ON p.user_id = c.user_id
      LEFT JOIN public.referral_codes rc ON rc.user_id = c.user_id
      WHERE (p_exclude_user_id IS NULL OR c.user_id <> p_exclude_user_id)
        AND (
          v_search IS NULL
          OR p.full_name ILIKE '%' || v_search || '%'
          OR COALESCE(c.customer_id, '') ILIKE '%' || v_search || '%'
          OR p.mobile_number ILIKE '%' || v_search || '%'
          OR COALESCE(rc.referral_code, '') ILIKE '%' || v_search || '%'
        )
      ORDER BY exact_match DESC, p.full_name ASC
      LIMIT v_limit
    ) q
  ), '[]'::JSON);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_preview_referral_earnings(
  p_token TEXT,
  p_amount NUMERIC DEFAULT 0,
  p_invested_date DATE DEFAULT NULL,
  p_referral_rate NUMERIC DEFAULT NULL,
  p_payout_day INTEGER DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today DATE := public.kolkata_today();
  v_start DATE := COALESCE(p_invested_date, public.kolkata_today());
  v_cycle INTEGER;
  v_default_rate NUMERIC(8, 6);
  v_rate NUMERIC(8, 6);
  v_tds_rate NUMERIC(8, 6);
  v_gross NUMERIC(15, 2);
  v_tds NUMERIC(15, 2);
  v_months INTEGER;
  v_last DATE;
BEGIN
  PERFORM public.admin_portal_session_username(p_token);

  SELECT s.referral_rate, s.tds_rate INTO v_default_rate, v_tds_rate
  FROM public.referral_settings s WHERE s.id = 1;
  v_default_rate := COALESCE(v_default_rate, 0.01);
  v_tds_rate := COALESCE(v_tds_rate, 0.02);

  IF p_referral_rate IS NOT NULL AND (p_referral_rate <= 0 OR p_referral_rate > 1) THEN
    RAISE EXCEPTION 'Referral rate must be more than 0%% and at most 100%%.';
  END IF;
  IF v_start < DATE '2000-01-01' OR v_start > DATE '2100-12-31' THEN
    RAISE EXCEPTION 'Enter a valid investment date.';
  END IF;
  v_rate := COALESCE(p_referral_rate, v_default_rate);
  v_cycle := CASE
    WHEN p_payout_day = ANY (ARRAY[1, 5, 10, 15, 20, 25]) THEN p_payout_day
    ELSE public.investment_cycle_day(v_start)
  END;

  v_gross := ROUND(GREATEST(COALESCE(p_amount, 0), 0) * v_rate, 2);
  v_tds := ROUND(v_gross * v_tds_rate, 2);

  SELECT COUNT(*)::INTEGER, MAX(d.credited_on) INTO v_months, v_last
  FROM private.referral_credit_dates(v_start, v_cycle, v_today) d;

  RETURN json_build_object(
    'default_referral_rate', v_default_rate,
    'referral_rate', v_rate,
    'tds_rate', v_tds_rate,
    'payout_day', v_cycle,
    'first_credit_on', public.referral_commission_credit_date(v_start, v_cycle),
    'last_credit_on', v_last,
    'months', v_months,
    'monthly_gross', v_gross,
    'monthly_tds', v_tds,
    'monthly_net', v_gross - v_tds,
    'total_gross', v_gross * v_months,
    'total_tds', v_tds * v_months,
    'total_net', (v_gross - v_tds) * v_months
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_referrer_options(TEXT, TEXT, UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_preview_referral_earnings(TEXT, NUMERIC, DATE, NUMERIC, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_referrer_options(TEXT, TEXT, UUID, INTEGER) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_preview_referral_earnings(TEXT, NUMERIC, DATE, NUMERIC, INTEGER) TO anon, authenticated, service_role;

-- Extra arguments are optional so the previously deployed portal keeps working.
DROP FUNCTION IF EXISTS public.admin_create_investment_request(UUID, NUMERIC, UUID, TEXT, DATE);

CREATE OR REPLACE FUNCTION public.admin_create_investment_request(p_user_id uuid, p_amount numeric, p_bank_account_id uuid, p_fund_title text DEFAULT NULL::text, p_invested_date date DEFAULT NULL::date, p_referrer_user_id uuid DEFAULT NULL::uuid, p_referral_rate numeric DEFAULT NULL::numeric, p_token text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_customer_id TEXT;
  v_amount NUMERIC(15, 2) := COALESCE(p_amount, 0);
  v_min NUMERIC(15, 2);
  v_max NUMERIC(15, 2);
  v_bank_id UUID;
  v_nominee_id UUID;
  v_investment_id UUID;
  v_title TEXT := trim(COALESCE(p_fund_title, ''));
  v_next_n INTEGER;
  v_anchor DATE := COALESCE(p_invested_date, public.kolkata_today());
  v_cycle INTEGER := public.investment_cycle_day(v_anchor);
  v_pay_date DATE;
  v_referral_code TEXT;
  v_referral_rate NUMERIC(8, 6) := 0.01;
BEGIN
  v_pay_date := public.admin_pay_date_for_cycle(v_anchor, v_cycle);
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Select a customer.';
  END IF;
  IF p_bank_account_id IS NULL THEN
    RAISE EXCEPTION 'Select a bank account number.';
  END IF;
  SELECT c.customer_id INTO v_customer_id
  FROM public.customers c
  WHERE c.user_id = p_user_id;
  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'Customer not found.';
  END IF;
  SELECT ba.id INTO v_bank_id
  FROM public.bank_accounts ba
  WHERE ba.id = p_bank_account_id AND ba.user_id = p_user_id;
  IF v_bank_id IS NULL THEN
    RAISE EXCEPTION 'Selected bank account does not belong to this customer.';
  END IF;
  SELECT min_investment_amount, max_investment_amount
  INTO v_min, v_max
  FROM public.admin_portal_settings
  WHERE id = 1;
  v_min := COALESCE(v_min, 10000);
  v_max := COALESCE(v_max, 10000000);
  IF v_amount < v_min OR v_amount > v_max THEN
    RAISE EXCEPTION 'Investment amount must be between ₹% and ₹%.',
      to_char(v_min, 'FM999,999,999,990'),
      to_char(v_max, 'FM999,999,999,990');
  END IF;
  IF v_title = '' THEN
    SELECT COUNT(*)::INTEGER + 1 INTO v_next_n
    FROM public.investments i
    WHERE i.user_id = p_user_id;
    v_title := 'Investment ' || v_next_n::TEXT;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.investments i
    WHERE i.user_id = p_user_id
      AND lower(trim(i.name)) = lower(v_title)
  ) THEN
    RAISE EXCEPTION 'An investment with this title already exists for this customer.';
  END IF;
  SELECT n.id INTO v_nominee_id
  FROM public.nominees n
  WHERE n.user_id = p_user_id
  ORDER BY n.created_at ASC
  LIMIT 1;
  IF v_nominee_id IS NULL THEN
    RAISE EXCEPTION 'Customer has no nominee. Add a nominee before creating an investment.';
  END IF;
  IF p_referrer_user_id IS NOT NULL THEN
    PERFORM public.admin_portal_session_username(p_token);
    IF p_referrer_user_id = p_user_id THEN
      RAISE EXCEPTION 'A customer cannot refer their own investment.';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.customers c
      JOIN public.profiles p ON p.user_id = c.user_id
      WHERE c.user_id = p_referrer_user_id
    ) THEN
      RAISE EXCEPTION 'Referrer not found.';
    END IF;
    IF p_referral_rate IS NOT NULL AND (ROUND(p_referral_rate, 6) <= 0 OR p_referral_rate > 1) THEN
      RAISE EXCEPTION 'Referral rate must be more than 0%% and at most 100%%.';
    END IF;
    IF v_anchor < DATE '2000-01-01' OR v_anchor > DATE '2100-12-31' THEN
      RAISE EXCEPTION 'Enter a valid investment date.';
    END IF;
    v_referral_code := public.ensure_user_referral_code(p_referrer_user_id);
    v_referral_rate := COALESCE(
      p_referral_rate,
      (SELECT s.referral_rate FROM public.referral_settings s WHERE s.id = 1),
      0.01
    );
  END IF;
  INSERT INTO public.investments (
    user_id, name, detail_subtitle, fund_amount, interest_rate, tds_percent,
    status, bank_account_id, nominee_id, pay_date, agreement_charges,
    current_value, total_earnings, tds_deducted_amount, completed_interest_periods,
    payout_day, invested_date, referral_code, referral_rate
  ) VALUES (
    p_user_id, v_title, v_title, v_amount, 0.05, 0.10,
    'Pending', v_bank_id, v_nominee_id, v_pay_date, 1000,
    v_amount, 0, 0, 0,
    v_cycle, p_invested_date, v_referral_code, v_referral_rate
  )
  RETURNING id INTO v_investment_id;
  RETURN json_build_object(
    'ok', true,
    'id', v_investment_id,
    'user_id', p_user_id,
    'customer_id', v_customer_id,
    'bank_account_id', v_bank_id,
    'fund_amount', v_amount,
    'name', v_title,
    'detail_subtitle', v_title,
    'status', 'Pending',
    'invested_date', p_invested_date,
    'referrer_user_id', p_referrer_user_id,
    'referral_code', v_referral_code,
    'referral_rate', CASE WHEN p_referrer_user_id IS NOT NULL THEN v_referral_rate END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_create_investment_request(UUID, NUMERIC, UUID, TEXT, DATE, UUID, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_create_investment_request(UUID, NUMERIC, UUID, TEXT, DATE, UUID, NUMERIC, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_referral_reward_on_investment_active()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_settings RECORD;
  v_rate NUMERIC(8, 6);
  v_tds_rate NUMERIC(8, 6);
  v_gross NUMERIC(15, 2);
  v_tds NUMERIC(15, 2);
  v_net NUMERIC(15, 2);
  v_start DATE := COALESCE(NEW.invested_date, public.kolkata_today());
BEGIN
  IF NEW.status <> 'Active'
     OR NOT (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    RETURN NEW;
  END IF;
  IF NEW.referrer_user_id IS NULL OR NEW.referral_code IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.referrer_user_id = NEW.user_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.referral_rewards
    WHERE investment_id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;
  SELECT referral_rate, tds_rate
  INTO v_settings
  FROM public.referral_settings
  WHERE id = 1;
  v_rate := COALESCE(NEW.referral_rate, v_settings.referral_rate, 0.01);
  v_tds_rate := COALESCE(v_settings.tds_rate, 0.02);
  IF v_rate <= 0 OR v_rate > 1 THEN
    v_rate := 0.01;
  END IF;
  v_gross := ROUND(NEW.fund_amount * v_rate, 2);
  v_tds := ROUND(v_gross * v_tds_rate, 2);
  v_net := ROUND(v_gross - v_tds, 2);
  INSERT INTO public.referral_rewards (
    referrer_user_id,
    referred_user_id,
    investment_id,
    referral_code,
    capital_amount,
    referral_rate,
    gross_bonus,
    tds_rate,
    tds_amount,
    net_bonus,
    status,
    accrual_start_date,
    accrual_payout_day
  )
  VALUES (
    NEW.referrer_user_id,
    NEW.user_id,
    NEW.id,
    NEW.referral_code,
    NEW.fund_amount,
    v_rate,
    v_gross,
    v_tds_rate,
    v_tds,
    v_net,
    'Pending',
    v_start,
    CASE WHEN NEW.payout_day = ANY (ARRAY[1, 5, 10, 15, 20, 25]) THEN NEW.payout_day
      ELSE public.investment_cycle_day(v_start) END
  )
  ON CONFLICT (investment_id) DO NOTHING;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.referral_monthly_earnings(p_referrer_user_id uuid)
 RETURNS TABLE(reward_id uuid, referred_user_id uuid, investment_id uuid, referred_name text, investment_code text, capital_amount numeric, referral_rate numeric, tds_rate numeric, gross_bonus numeric, tds_amount numeric, net_bonus numeric, referral_code text, investment_date date, credited_on date, period_index integer, reward_status text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      AND rr.accrual_start_date IS NULL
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
    )
  UNION ALL
  SELECT
    a.reward_id,
    a.referred_user_id,
    a.investment_id,
    COALESCE(NULLIF(btrim(p.full_name), ''), 'Referred customer'),
    i.code,
    a.capital_amount,
    a.referral_rate,
    a.tds_rate,
    a.gross_bonus,
    a.tds_amount,
    a.net_bonus,
    a.referral_code,
    a.investment_date,
    a.credited_on,
    a.period_index,
    a.status,
    a.created_at
  FROM private.referral_accrued_months(p_referrer_user_id) a
  JOIN public.profiles p ON p.user_id = a.referred_user_id
  JOIN public.investments i ON i.id = a.investment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_referral_stats()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        i.fund_amount * COALESCE(NULLIF(i.referral_rate, 0), v_referral_rate) * (1 - v_tds_rate),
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_tds_dashboard()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today DATE := public.admin_ist_today();
  v_fy_start DATE;
  v_fy_end DATE;
  v_month_start DATE;
  v_current_q INTEGER;
  v_fy_short TEXT;
  v_fy_long TEXT;
  v_total_interest NUMERIC(15, 2);
  v_total_referral NUMERIC(15, 2);
  v_month_interest NUMERIC(15, 2);
  v_month_referral NUMERIC(15, 2);
  v_fy_interest NUMERIC(15, 2);
  v_fy_referral NUMERIC(15, 2);
  v_rows JSON;
  v_referral_rows JSON;
  v_quarters JSON;
BEGIN
  v_fy_start := public.admin_india_fy_start(v_today);
  v_fy_end := (v_fy_start + INTERVAL '1 year')::DATE;
  v_month_start := date_trunc('month', v_today)::DATE;
  v_current_q := public.admin_india_fy_quarter(v_today);
  v_fy_short :=
    'FY' || to_char(v_fy_start, 'YY') || '-' || to_char(v_fy_end - 1, 'YY');
  v_fy_long :=
    'Financial Year ' || to_char(v_fy_start, 'YYYY') || '-' || to_char(v_fy_end - 1, 'YY');
  SELECT COALESCE(SUM(i.tds_deducted_amount), 0)
  INTO v_total_interest
  FROM public.investments i;
  SELECT COALESCE(SUM(r.tds_amount), 0)
  INTO v_total_referral
  FROM private.referral_commission_entries() r;
  WITH periods AS (
    SELECT
      i.id,
      i.code,
      i.fund_amount,
      i.tds_percent,
      i.invested_date,
      p.full_name,
      period_no,
      public.admin_monthly_interest(i.fund_amount, i.interest_rate) AS gross_interest,
      public.admin_monthly_tds(i.fund_amount, i.interest_rate, i.tds_percent) AS tds_amount,
      (i.invested_date + ((period_no - 1) * 30)) AS period_start,
      (i.invested_date + (period_no * 30)) AS period_end
    FROM public.investments i
    INNER JOIN public.profiles p ON p.user_id = i.user_id
    CROSS JOIN LATERAL generate_series(1, GREATEST(i.completed_interest_periods, 0)) AS period_no
    WHERE i.invested_date IS NOT NULL
      AND i.completed_interest_periods > 0
  ),
  referral_days AS (
    SELECT
      r.entry_id AS id,
      r.investment_id,
      r.referral_code,
      r.capital_amount,
      r.gross_bonus,
      r.tds_rate,
      r.tds_amount,
      r.net_bonus,
      r.status,
      ref.full_name AS referrer_name,
      cust.full_name AS referred_name,
      i.code AS investment_code,
      r.investment_date AS invested_date,
      r.credited_on
    FROM private.referral_commission_entries() r
    LEFT JOIN public.profiles ref ON ref.user_id = r.referrer_user_id
    LEFT JOIN public.profiles cust ON cust.user_id = r.referred_user_id
    LEFT JOIN public.investments i ON i.id = r.investment_id
  )
  SELECT
    COALESCE((
      SELECT SUM(pr.tds_amount)
      FROM periods pr
      WHERE pr.period_end >= v_month_start AND pr.period_end <= v_today
    ), 0),
    COALESCE((
      SELECT SUM(rd.tds_amount)
      FROM referral_days rd
      WHERE rd.credited_on >= v_month_start AND rd.credited_on <= v_today
    ), 0),
    COALESCE((
      SELECT SUM(pr.tds_amount)
      FROM periods pr
      WHERE pr.period_end >= v_fy_start
        AND pr.period_end < v_fy_end
        AND pr.period_end <= v_today
    ), 0),
    COALESCE((
      SELECT SUM(rd.tds_amount)
      FROM referral_days rd
      WHERE rd.credited_on >= v_fy_start
        AND rd.credited_on < v_fy_end
        AND rd.credited_on <= v_today
    ), 0),
    COALESCE((
      SELECT json_agg(row_json ORDER BY credited_date DESC, customer_name, investment_code)
      FROM (
        SELECT
          json_build_object(
            'investment_id', pr.id,
            'customer_name', pr.full_name,
            'investment_code', pr.code,
            'principal', pr.fund_amount,
            'gross_interest', pr.gross_interest,
            'tds_percent', pr.tds_percent,
            'tds_amount', pr.tds_amount,
            'quarter', public.admin_india_fy_quarter(pr.period_end),
            'period', 'Q' || public.admin_india_fy_quarter(pr.period_end)::TEXT || ' ' || v_fy_short,
            'invested_date', pr.invested_date,
            'period_from', pr.period_start,
            'period_to', pr.period_end,
            'credited_date', pr.period_end,
            'period_no', pr.period_no
          ) AS row_json,
          pr.period_end AS credited_date,
          pr.full_name AS customer_name,
          pr.code AS investment_code
        FROM periods pr
        WHERE pr.period_end >= v_fy_start
          AND pr.period_end < v_fy_end
          AND pr.period_end <= v_today
      ) filings
    ), '[]'::JSON),
    COALESCE((
      SELECT json_agg(row_json ORDER BY credited_on DESC, referrer_name)
      FROM (
        SELECT
          json_build_object(
            'id', rd.id,
            'referrer_name', COALESCE(rd.referrer_name, '—'),
            'referred_name', COALESCE(rd.referred_name, '—'),
            'investment_id', rd.investment_id,
            'investment_code', COALESCE(rd.investment_code, '—'),
            'referral_code', COALESCE(rd.referral_code, '—'),
            'capital_amount', rd.capital_amount,
            'gross_bonus', rd.gross_bonus,
            'tds_rate', rd.tds_rate,
            'tds_amount', rd.tds_amount,
            'net_bonus', rd.net_bonus,
            'status', rd.status,
            'invested_date', rd.invested_date,
            'credited_on', rd.credited_on,
            'quarter', public.admin_india_fy_quarter(rd.credited_on),
            'period', 'Q' || public.admin_india_fy_quarter(rd.credited_on)::TEXT || ' ' || v_fy_short
          ) AS row_json,
          rd.credited_on,
          rd.referrer_name
        FROM referral_days rd
        WHERE rd.credited_on >= v_fy_start
          AND rd.credited_on < v_fy_end
          AND rd.credited_on <= v_today
      ) referral_filings
    ), '[]'::JSON),
    COALESCE((
      SELECT json_agg(q_json ORDER BY quarter DESC)
      FROM (
        SELECT
          q.quarter,
          json_build_object(
            'quarter', q.quarter,
            'label', 'Q' || q.quarter::TEXT || ' Deductions',
            'amount', COALESCE(sums.amount, 0),
            'isCurrent', q.quarter = v_current_q
          ) AS q_json
        FROM generate_series(1, v_current_q) AS q(quarter)
        LEFT JOIN (
          SELECT quarter, SUM(amount) AS amount
          FROM (
            SELECT
              public.admin_india_fy_quarter(pr.period_end) AS quarter,
              SUM(pr.tds_amount) AS amount
            FROM periods pr
            WHERE pr.period_end >= v_fy_start
              AND pr.period_end < v_fy_end
              AND pr.period_end <= v_today
            GROUP BY 1
            UNION ALL
            SELECT
              public.admin_india_fy_quarter(rd.credited_on) AS quarter,
              SUM(rd.tds_amount) AS amount
            FROM referral_days rd
            WHERE rd.credited_on >= v_fy_start
              AND rd.credited_on < v_fy_end
              AND rd.credited_on <= v_today
            GROUP BY 1
          ) combined
          GROUP BY quarter
        ) sums ON sums.quarter = q.quarter
      ) quarter_rows
    ), '[]'::JSON)
  INTO
    v_month_interest,
    v_month_referral,
    v_fy_interest,
    v_fy_referral,
    v_rows,
    v_referral_rows,
    v_quarters;
  RETURN json_build_object(
    'kpis', json_build_object(
      'totalTds', v_total_interest + v_total_referral,
      'totalInterestTds', v_total_interest,
      'totalReferralTds', v_total_referral,
      'currentMonthTds', v_month_interest + v_month_referral,
      'monthInterestTds', v_month_interest,
      'monthReferralTds', v_month_referral,
      'currentFyTds', v_fy_interest + v_fy_referral,
      'fyInterestTds', v_fy_interest,
      'fyReferralTds', v_fy_referral,
      'fyLabel', v_fy_long,
      'fyShort', v_fy_short
    ),
    'rows', v_rows,
    'referral_rows', v_referral_rows,
    'quarters', v_quarters
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_referrals(p_limit integer DEFAULT 10, p_offset integer DEFAULT 0)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  WITH totals AS MATERIALIZED (SELECT * FROM private.referral_reward_totals()),
  paid AS (
    SELECT x.referrer_user_id, SUM(x.paid_net) AS paid_net
    FROM totals x
    WHERE x.status = 'Paid'
    GROUP BY x.referrer_user_id
  )
  SELECT
  (SELECT json_build_object(
    'totalReferrals', COUNT(DISTINCT k.referred_user_id),
    'grossCommission', COALESCE(SUM(k.gross_bonus), 0),
    'tdsAmount', COALESCE(SUM(k.tds_amount), 0),
    'netCommission', COALESCE(SUM(k.net_bonus), 0)
  ) FROM totals k),
  (SELECT COUNT(*) FROM totals),
  (SELECT COALESCE(json_agg(row_json ORDER BY credited_on DESC NULLS LAST, created_at DESC), '[]'::JSON)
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
        'lifetime_paid_net', COALESCE(paid.paid_net, 0),
        'paid_net', rr.paid_net,
        'months_credited', rr.months_credited,
        'monthly_net', rr.monthly_net,
        'created_at', rr.created_at,
        'credited_on', rr.credited_on
      ) AS row_json,
      rr.created_at,
      rr.credited_on AS credited_on
    FROM totals rr
    LEFT JOIN paid ON paid.referrer_user_id = rr.referrer_user_id
    LEFT JOIN public.profiles ref ON ref.user_id = rr.referrer_user_id
    LEFT JOIN public.profiles cust ON cust.user_id = rr.referred_user_id
    LEFT JOIN public.investments i ON i.id = rr.investment_id
    ORDER BY credited_on DESC NULLS LAST, rr.created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  ) paged)
  INTO v_kpis, v_total, v_rows;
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_decide_referral(p_id uuid, p_action text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_action TEXT := lower(trim(COALESCE(p_action, '')));
  v_row public.referral_rewards%ROWTYPE;
  v_code TEXT;
  v_net NUMERIC(15, 2);
BEGIN
  SELECT *
  INTO v_row
  FROM public.referral_rewards
  WHERE id = p_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referral commission not found';
  END IF;
  v_net := v_row.net_bonus;
  IF v_row.accrual_start_date IS NOT NULL THEN
    SELECT COALESCE(SUM(m.net_bonus), 0) INTO v_net
    FROM private.referral_accrued_months(NULL, p_id) m;
  END IF;
  IF v_action = 'pay' THEN
    IF v_row.accrual_start_date IS NOT NULL AND v_net <= 0 THEN
      RAISE EXCEPTION 'No referral commission has been earned yet. The first credit is on %.',
        to_char(public.referral_commission_credit_date(v_row.accrual_start_date, v_row.accrual_payout_day), 'DD Mon YYYY');
    END IF;
    UPDATE public.referral_rewards
    SET status = 'Paid'
    WHERE id = p_id
    RETURNING * INTO v_row;
    SELECT code INTO v_code
    FROM public.investments
    WHERE id = v_row.investment_id;
    INSERT INTO public.transactions (
      user_id, transaction_type, amount, investment_id, investment_plan_id,
      reference_id, transaction_date, source_type, source_id
    )
    VALUES (
      v_row.referrer_user_id,
      'referral_bonus',
      v_net,
      v_row.investment_id,
      COALESCE(v_code, '—'),
      v_row.id::TEXT,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE,
      'referral',
      v_row.id
    )
    ON CONFLICT (source_type, source_id) DO NOTHING;
  ELSIF v_action = 'hold' THEN
    DELETE FROM public.transactions
    WHERE source_type = 'referral' AND source_id = p_id;
    UPDATE public.referral_rewards
    SET status = 'Pending'
    WHERE id = p_id
    RETURNING * INTO v_row;
  ELSE
    RAISE EXCEPTION 'Action must be pay or hold.';
  END IF;
  RETURN json_build_object(
    'id', v_row.id,
    'status', v_row.status,
    'net_bonus', v_net,
    'action', v_action
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_report_sheet_referrals(p_from date, p_to date)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(json_agg(row_obj ORDER BY created_at DESC), '[]'::JSON)
  FROM (
    SELECT
      json_build_object(
        'Referrer', COALESCE(ref.full_name, 'Referrer'),
        'Referred Customer', COALESCE(cust.full_name, 'Customer'),
        'Investment ID', i.code,
        'Investment Amount', rr.capital_amount,
        'Commission Rate', rr.referral_rate,
        'Gross Commission', rr.gross_bonus,
        'TDS Rate', rr.tds_rate,
        'TDS', rr.tds_amount,
        'Net Commission', rr.net_bonus,
        'Status', rr.status,
        'Date', rr.credited_on
      ) AS row_obj,
      rr.sort_at AS created_at
    FROM private.referral_commission_entries() rr
    LEFT JOIN public.profiles ref ON ref.user_id = rr.referrer_user_id
    LEFT JOIN public.profiles cust ON cust.user_id = rr.referred_user_id
    LEFT JOIN public.investments i ON i.id = rr.investment_id
    WHERE rr.credited_on BETWEEN p_from AND p_to
    ORDER BY rr.sort_at DESC
    LIMIT 20000
  ) src;
$function$;

CREATE OR REPLACE FUNCTION public.admin_report_sheet_wealth(p_from date, p_to date)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_aum NUMERIC(15, 2);
  v_invested NUMERIC(15, 2);
  v_active BIGINT;
  v_inflow NUMERIC(15, 2);
  v_outflow NUMERIC(15, 2);
  v_tds NUMERIC(15, 2);
  v_referral_net NUMERIC(15, 2);
BEGIN
  SELECT public.admin_wealth_as_of(p_to) INTO v_aum;
  SELECT COALESCE(SUM(i.fund_amount), 0), COUNT(*)
  INTO v_invested, v_active
  FROM public.investments i
  WHERE i.status = 'Active';
  SELECT
    COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'instant_credit'), 0),
    COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'withdrawal'), 0)
  INTO v_inflow, v_outflow
  FROM public.transactions t
  WHERE t.transaction_date BETWEEN p_from AND p_to;
  SELECT COALESCE(SUM(i.tds_deducted_amount), 0)
  INTO v_tds
  FROM public.investments i;
  SELECT COALESCE(SUM(rr.paid_net), 0)
  INTO v_referral_net
  FROM private.referral_reward_totals() rr
  WHERE rr.status = 'Paid';
  RETURN json_build_array(
    json_build_object('Metric', 'AUM as of period end', 'Value', COALESCE(v_aum, 0)),
    json_build_object('Metric', 'Active principal', 'Value', v_invested),
    json_build_object('Metric', 'Active plans', 'Value', v_active),
    json_build_object('Metric', 'Inflow in range', 'Value', v_inflow),
    json_build_object('Metric', 'Outflow in range', 'Value', v_outflow),
    json_build_object('Metric', 'Lifetime investment TDS', 'Value', v_tds),
    json_build_object('Metric', 'Lifetime paid referral net', 'Value', v_referral_net)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_report_sheet_payouts(p_from date, p_to date)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_from DATE := COALESCE(p_from, public.admin_ist_today());
  v_to DATE := COALESCE(p_to, public.admin_ist_today() + 31);
BEGIN
  IF v_from > v_to THEN
    RAISE EXCEPTION 'Start date must be on or before end date.';
  END IF;
  RETURN COALESCE((
    SELECT json_agg(row_json ORDER BY payout_date DESC, customer_name ASC, plan_no ASC)
    FROM (
      SELECT
        json_build_object(
          'Payout Date', d.payout_date,
          'Payout Day', COALESCE(i.payout_day, 10),
          'Customer Name', p.full_name,
          'Customer ID', c.customer_id,
          'Mobile', p.mobile_number,
          'Email', p.email_address,
          'PAN', k.pan_number,
          'Plan No', i.code,
          'Plan Name', i.name,
          'Investment Status', i.status,
          'Principal', i.fund_amount,
          'Interest Rate', i.interest_rate,
          'File TDS', (COALESCE(i.tds_percent, 0) > 0),
          'Interest TDS %', CASE WHEN COALESCE(i.tds_percent, 0) > 0 THEN i.tds_percent ELSE 0 END,
          'Gross Interest', public.admin_monthly_interest(i.fund_amount, i.interest_rate),
          'Interest TDS', public.admin_monthly_tds(
            i.fund_amount,
            i.interest_rate,
            CASE WHEN COALESCE(i.tds_percent, 0) > 0 THEN i.tds_percent ELSE 0 END
          ),
          'Net Interest Payable', public.admin_monthly_net(
            i.fund_amount,
            i.interest_rate,
            CASE WHEN COALESCE(i.tds_percent, 0) > 0 THEN i.tds_percent ELSE 0 END
          ),
          'Invested Date', i.invested_date,
          'Account Holder', COALESCE(to_jsonb(ba)->>'account_holder_name', p.full_name),
          'Bank Name', ba.bank_name,
          'Account Number', ba.account_number,
          'IFSC', ba.ifsc_code,
          'Branch', COALESCE(to_jsonb(ba)->>'branch_name', ''),
          'Account Type', ba.account_type,
          'Referrer Name', CASE WHEN rr.id IS NOT NULL THEN ref.full_name END,
          'Referral Code', CASE WHEN rr.id IS NOT NULL THEN COALESCE(rr.referral_code, i.referral_code) END,
          'Referral Rate', rr.referral_rate,
          'Referral Gross Commission', CASE WHEN rr.id IS NULL THEN NULL WHEN rr.accrual_start_date IS NULL THEN rr.gross_bonus ELSE ROUND(GREATEST(0, rr.capital_amount - COALESCE(partials.paid, 0)) * rr.referral_rate, 2) END,
          'Referral TDS Rate', rr.tds_rate,
          'Referral TDS', CASE WHEN rr.id IS NULL THEN NULL WHEN rr.accrual_start_date IS NULL THEN rr.tds_amount ELSE ROUND(ROUND(GREATEST(0, rr.capital_amount - COALESCE(partials.paid, 0)) * rr.referral_rate, 2) * rr.tds_rate, 2) END,
          'Referral Net Payout', CASE WHEN rr.id IS NULL THEN NULL WHEN rr.accrual_start_date IS NULL THEN rr.net_bonus ELSE ROUND(GREATEST(0, rr.capital_amount - COALESCE(partials.paid, 0)) * rr.referral_rate, 2) - ROUND(ROUND(GREATEST(0, rr.capital_amount - COALESCE(partials.paid, 0)) * rr.referral_rate, 2) * rr.tds_rate, 2) END,
          'Referral Status', rr.status
        ) AS row_json,
        d.payout_date,
        p.full_name AS customer_name,
        i.code AS plan_no
      FROM public.investments i
      INNER JOIN public.profiles p ON p.user_id = i.user_id
      LEFT JOIN public.customers c ON c.user_id = i.user_id
      LEFT JOIN public.kyc_documents k ON k.user_id = i.user_id
      LEFT JOIN public.bank_accounts ba ON ba.id = i.bank_account_id
      CROSS JOIN LATERAL (
        SELECT make_date(
          EXTRACT(YEAR FROM month_start)::INT,
          EXTRACT(MONTH FROM month_start)::INT,
          COALESCE(i.payout_day, 10)
        ) AS payout_date
        FROM generate_series(
          date_trunc('month', v_from)::DATE,
          date_trunc('month', v_to)::DATE,
          INTERVAL '1 month'
        ) AS month_start
      ) d
      LEFT JOIN public.referral_rewards rr
        ON rr.investment_id = i.id AND rr.status = 'Pending'
        AND (
          rr.accrual_start_date IS NULL
          OR d.payout_date >= date_trunc('month', public.referral_commission_credit_date(rr.accrual_start_date, rr.accrual_payout_day))::DATE
        )
      LEFT JOIN public.profiles ref
        ON ref.user_id = COALESCE(rr.referrer_user_id, i.referrer_user_id)
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(w.withdrawal_amount), 0) AS paid
        FROM public.withdrawals w
        LEFT JOIN public.transactions t
          ON t.source_type = 'withdrawal' AND t.source_id = w.id
        WHERE w.investment_id = i.id
          AND w.status IN ('Approved', 'Paid')
          AND lower(COALESCE(w.strategy, 'full')) = 'partial'
          AND COALESCE(t.transaction_date, w.requested_on) < d.payout_date
      ) partials ON TRUE
      WHERE i.status = 'Active'
        AND i.invested_date IS NOT NULL
        AND COALESCE(i.payout_day, 10) = ANY (ARRAY[1, 5, 10, 15, 20, 25])
        AND d.payout_date BETWEEN v_from AND v_to
        AND d.payout_date >= i.invested_date
    ) q
  ), '[]'::JSON);
END;
$function$;

NOTIFY pgrst, 'reload schema';
