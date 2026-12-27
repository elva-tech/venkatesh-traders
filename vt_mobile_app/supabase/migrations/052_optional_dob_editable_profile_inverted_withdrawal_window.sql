-- Date of birth is optional at registration.
-- Customers can update their own profile fields.
-- Withdrawal lock is inverted: the investment day and the previous 4 days
-- are locked. Every other day is open. Example: invested on the 25th,
-- locked on the 21st through the 25th.

ALTER TABLE public.profiles
  ALTER COLUMN date_of_birth DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.withdrawal_request_window_open(p_invested_date DATE, p_today DATE)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_month DATE;
  v_end DATE;
BEGIN
  IF p_invested_date IS NULL OR p_today IS NULL OR p_today < p_invested_date THEN
    RETURN FALSE;
  END IF;

  FOR v_month IN
    SELECT generate_series(
      date_trunc('month', p_today)::DATE - INTERVAL '1 month',
      date_trunc('month', p_today)::DATE + INTERVAL '1 month',
      INTERVAL '1 month'
    )::DATE
  LOOP
    v_end := public.withdrawal_window_end(
      p_invested_date,
      EXTRACT(YEAR FROM v_month)::INTEGER,
      EXTRACT(MONTH FROM v_month)::INTEGER
    );
    IF p_today BETWEEN (v_end - 4) AND v_end THEN
      RETURN FALSE;
    END IF;
  END LOOP;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.withdrawal_request_window_message(p_invested_date DATE, p_today DATE)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_today DATE := COALESCE(p_today, (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE);
  v_month DATE;
  v_end DATE;
  v_start DATE;
  v_next_open DATE;
  v_found BOOLEAN := FALSE;
BEGIN
  IF p_invested_date IS NULL THEN
    RETURN 'Withdrawal dates are unavailable for this investment.';
  END IF;

  FOR v_month IN
    SELECT generate_series(
      date_trunc('month', v_today)::DATE - INTERVAL '1 month',
      date_trunc('month', v_today)::DATE + INTERVAL '1 month',
      INTERVAL '1 month'
    )::DATE
  LOOP
    v_end := public.withdrawal_window_end(
      p_invested_date,
      EXTRACT(YEAR FROM v_month)::INTEGER,
      EXTRACT(MONTH FROM v_month)::INTEGER
    );
    IF v_today BETWEEN (v_end - 4) AND v_end THEN
      v_found := TRUE;
      EXIT;
    END IF;
  END LOOP;

  IF NOT v_found THEN
    v_end := public.withdrawal_window_end(
      p_invested_date,
      EXTRACT(YEAR FROM v_today)::INTEGER,
      EXTRACT(MONTH FROM v_today)::INTEGER
    );
  END IF;
  v_start := v_end - 4;

  IF public.withdrawal_request_window_open(p_invested_date, v_today) THEN
    RETURN 'Withdrawals for this investment are locked from '
      || to_char(v_start, 'FMDD Mon YYYY')
      || ' to '
      || to_char(v_end, 'FMDD Mon YYYY')
      || '. You can request a withdrawal on the other dates.';
  END IF;

  v_next_open := v_end + 1;
  IF v_today < p_invested_date THEN
    v_next_open := p_invested_date;
    WHILE NOT public.withdrawal_request_window_open(p_invested_date, v_next_open) LOOP
      v_next_open := v_next_open + 1;
    END LOOP;
  END IF;

  RETURN 'Withdrawals for this investment are locked from '
    || to_char(v_start, 'FMDD Mon YYYY')
    || ' to '
    || to_char(v_end, 'FMDD Mon YYYY')
    || '. The next open date is '
    || to_char(v_next_open, 'FMDD Mon YYYY')
    || '.';
END;
$$;
