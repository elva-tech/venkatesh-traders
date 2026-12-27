-- Interest TDS rows are one completed period each, with the date that period
-- was credited. Admin customer creation can use a chosen customer date, and
-- date of birth is optional.

CREATE OR REPLACE FUNCTION public.admin_get_tds_dashboard()
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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
  FROM public.referral_rewards r;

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
      r.id,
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
      i.invested_date,
      (r.created_at AT TIME ZONE 'Asia/Kolkata')::DATE AS credited_on
    FROM public.referral_rewards r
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
$$;

DROP FUNCTION IF EXISTS public.admin_create_customer(
  TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
);

CREATE OR REPLACE FUNCTION public.admin_create_customer(
  p_full_name TEXT,
  p_email TEXT,
  p_mobile TEXT,
  p_date_of_birth DATE,
  p_nominee_name TEXT,
  p_nominee_relationship TEXT,
  p_address TEXT,
  p_account_holder_name TEXT,
  p_account_number TEXT,
  p_ifsc_code TEXT,
  p_branch_name TEXT,
  p_account_type TEXT,
  p_pan_number TEXT DEFAULT NULL,
  p_aadhaar_number TEXT DEFAULT NULL,
  p_nominee_aadhaar TEXT DEFAULT NULL,
  p_nominee_pan TEXT DEFAULT NULL,
  p_nominee_mobile TEXT DEFAULT NULL,
  p_customer_date DATE DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $$
DECLARE
  v_user_id UUID := gen_random_uuid();
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_mobile_digits TEXT := public.normalize_mobile_digits(p_mobile);
  v_full_name TEXT := trim(COALESCE(p_full_name, ''));
  v_nominee_name TEXT := trim(COALESCE(p_nominee_name, ''));
  v_relationship TEXT := trim(COALESCE(p_nominee_relationship, ''));
  v_address TEXT := trim(COALESCE(p_address, ''));
  v_holder TEXT := trim(COALESCE(p_account_holder_name, ''));
  v_account TEXT := regexp_replace(COALESCE(p_account_number, ''), '\s', '', 'g');
  v_ifsc TEXT := upper(regexp_replace(COALESCE(p_ifsc_code, ''), '\s', '', 'g'));
  v_branch TEXT := trim(COALESCE(p_branch_name, ''));
  v_account_type TEXT := initcap(trim(COALESCE(p_account_type, 'Savings')));
  v_pan TEXT := upper(regexp_replace(COALESCE(p_pan_number, ''), '\s', '', 'g'));
  v_aadhaar TEXT := regexp_replace(COALESCE(p_aadhaar_number, ''), '\D', '', 'g');
  v_nominee_aadhaar TEXT := regexp_replace(COALESCE(p_nominee_aadhaar, ''), '\D', '', 'g');
  v_nominee_pan TEXT := upper(regexp_replace(COALESCE(p_nominee_pan, ''), '\s', '', 'g'));
  v_nominee_mobile TEXT := regexp_replace(COALESCE(p_nominee_mobile, ''), '\D', '', 'g');
  v_temp_password TEXT;
  v_customer_id TEXT;
  v_bank_id UUID;
  v_nominee_id UUID;
  v_instance_id UUID;
  v_customer_date DATE := COALESCE(p_customer_date, public.kolkata_today());
  v_created_at TIMESTAMPTZ := (v_customer_date::TIMESTAMP AT TIME ZONE 'Asia/Kolkata');
BEGIN
  IF v_full_name = '' THEN RAISE EXCEPTION 'Full name is required.'; END IF;

  IF v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' THEN
    RAISE EXCEPTION 'Enter a valid email address.';
  END IF;

  IF v_mobile_digits IS NULL OR length(v_mobile_digits) <> 10 OR v_mobile_digits !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'Enter a valid 10-digit Indian mobile number.';
  END IF;

  IF p_date_of_birth IS NOT NULL THEN
    IF p_date_of_birth > public.kolkata_today() THEN
      RAISE EXCEPTION 'Enter a valid date of birth.';
    END IF;
    IF p_date_of_birth > (public.kolkata_today() - INTERVAL '18 years') THEN
      RAISE EXCEPTION 'Customer must be at least 18 years old.';
    END IF;
  END IF;

  IF v_nominee_name = '' THEN RAISE EXCEPTION 'Nominee name is required.'; END IF;
  IF v_relationship = '' THEN RAISE EXCEPTION 'Nominee relationship is required.'; END IF;

  IF v_nominee_aadhaar = '' OR v_nominee_aadhaar !~ '^[0-9]{12}$' THEN
    RAISE EXCEPTION 'Nominee Aadhaar number must be 12 digits.';
  END IF;

  IF v_nominee_pan = '' OR v_nominee_pan !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' THEN
    RAISE EXCEPTION 'Enter a valid nominee PAN (e.g. ABCDE1234F).';
  END IF;

  IF v_nominee_mobile = '' OR v_nominee_mobile !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'Enter a valid 10-digit nominee mobile number.';
  END IF;

  IF v_address = '' THEN RAISE EXCEPTION 'Full address is required.'; END IF;
  IF v_pan = '' THEN RAISE EXCEPTION 'PAN number is required.'; END IF;

  IF v_pan !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' THEN
    RAISE EXCEPTION 'Enter a valid PAN (e.g. ABCDE1234F).';
  END IF;

  IF v_aadhaar = '' THEN RAISE EXCEPTION 'Aadhaar number is required.'; END IF;

  IF v_aadhaar !~ '^[0-9]{12}$' THEN
    RAISE EXCEPTION 'Aadhaar number must be 12 digits.';
  END IF;

  IF v_holder = '' THEN RAISE EXCEPTION 'Account holder name is required.'; END IF;

  IF v_account !~ '^[0-9]{9,18}$' THEN
    RAISE EXCEPTION 'Account number must be 9 to 18 digits.';
  END IF;

  IF v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN
    RAISE EXCEPTION 'Enter a valid IFSC code (e.g. SBIN0001234).';
  END IF;

  IF v_branch = '' THEN RAISE EXCEPTION 'Branch name is required.'; END IF;

  IF v_account_type NOT IN ('Savings', 'Current') THEN
    RAISE EXCEPTION 'Account type must be Savings or Current.';
  END IF;

  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email) THEN
    RAISE EXCEPTION 'An account with this email already exists.';
  END IF;

  IF NOT public.is_email_mobile_combo_available(v_email, v_mobile_digits) THEN
    RAISE EXCEPTION 'This email and mobile combination is already registered.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE public.normalize_mobile_digits(mobile_number) = v_mobile_digits
  ) THEN
    RAISE EXCEPTION 'This mobile number is already registered.';
  END IF;

  v_temp_password := 'Cust@' || right(v_mobile_digits, 4) || '!';

  SELECT id INTO v_instance_id FROM auth.instances LIMIT 1;
  IF v_instance_id IS NULL THEN
    v_instance_id := '00000000-0000-0000-0000-000000000000';
  END IF;

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) VALUES (
    v_instance_id,
    v_user_id,
    'authenticated',
    'authenticated',
    v_email,
    crypt(v_temp_password, gen_salt('bf')),
    NOW(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', v_full_name, 'created_by', 'admin_portal'),
    v_created_at,
    NOW(),
    '',
    '',
    '',
    ''
  );

  INSERT INTO auth.identities (
    id, user_id, identity_data, provider, provider_id,
    last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(),
    v_user_id,
    jsonb_build_object('sub', v_user_id::text, 'email', v_email),
    'email',
    v_email,
    NOW(),
    v_created_at,
    NOW()
  );

  INSERT INTO public.profiles (
    user_id, full_name, mobile_number, email_address, date_of_birth,
    address, authorized, mobile_verified, created_at
  ) VALUES (
    v_user_id,
    v_full_name,
    '+91' || v_mobile_digits,
    v_email,
    p_date_of_birth,
    v_address,
    TRUE,
    TRUE,
    v_created_at
  );

  SELECT customer_id INTO v_customer_id
  FROM public.customers
  WHERE user_id = v_user_id;

  IF v_customer_id IS NULL THEN
    v_customer_id := public.ensure_customer_for_user(v_user_id);
  END IF;

  UPDATE public.customers
  SET created_at = v_created_at, updated_at = NOW()
  WHERE user_id = v_user_id;

  INSERT INTO public.kyc_documents (user_id, aadhaar_number, pan_number, created_at)
  VALUES (v_user_id, v_aadhaar, v_pan, v_created_at)
  ON CONFLICT (user_id) DO UPDATE
    SET aadhaar_number = EXCLUDED.aadhaar_number,
        pan_number = EXCLUDED.pan_number,
        created_at = EXCLUDED.created_at;

  INSERT INTO public.bank_accounts (
    user_id, bank_name, account_number, ifsc_code, account_type,
    is_primary, account_holder_name, branch_name, created_at
  ) VALUES (
    v_user_id,
    COALESCE(NULLIF(v_branch, ''), left(v_ifsc, 4)),
    v_account,
    v_ifsc,
    v_account_type,
    TRUE,
    v_holder,
    v_branch,
    v_created_at
  )
  RETURNING id INTO v_bank_id;

  INSERT INTO public.nominees (
    user_id, nominee_name, relationship, nominee_aadhaar, created_at
  ) VALUES (
    v_user_id,
    v_nominee_name,
    v_relationship,
    v_nominee_aadhaar,
    v_created_at
  )
  RETURNING id INTO v_nominee_id;

  BEGIN
    EXECUTE 'UPDATE public.nominees SET nominee_pan = $1, nominee_mobile = $2 WHERE id = $3'
      USING v_nominee_pan, v_nominee_mobile, v_nominee_id;
  EXCEPTION WHEN undefined_column THEN
    NULL;
  END;

  RETURN json_build_object(
    'ok', true,
    'user_id', v_user_id,
    'customer_id', v_customer_id,
    'bank_account_id', v_bank_id,
    'nominee_id', v_nominee_id,
    'customer_date', v_customer_date
  );
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Customer with this email or mobile already exists.';
  WHEN OTHERS THEN
    RAISE EXCEPTION '%', SQLERRM;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_tds_dashboard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_tds_dashboard() TO anon, authenticated;

REVOKE ALL ON FUNCTION public.admin_create_customer(
  TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_create_customer(
  TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE
) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
