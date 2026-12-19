-- Include each referred investment's referral percentage in the mobile history.

DROP FUNCTION IF EXISTS public.get_my_referral_history();

CREATE FUNCTION public.get_my_referral_history()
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
  ORDER BY m.credited_on DESC, m.investment_date DESC, m.investment_code;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_referral_history() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_referral_history() TO authenticated;
NOTIFY pgrst, 'reload schema';
