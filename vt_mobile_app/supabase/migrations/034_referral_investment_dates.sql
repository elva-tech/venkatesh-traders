-- Add investment-level dates to the referral history shown in the investor app.
-- A referral reward belongs to its investment; use that investment's date, not
-- the reward-row creation date.

DROP FUNCTION IF EXISTS public.get_my_referral_history();

CREATE FUNCTION public.get_my_referral_history()
RETURNS TABLE (
  id UUID,
  investment_id UUID,
  referred_name TEXT,
  investment_code TEXT,
  capital_amount NUMERIC,
  net_bonus NUMERIC,
  referral_code TEXT,
  created_at TIMESTAMPTZ,
  investment_date DATE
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
    rr.id,
    rr.investment_id,
    p.full_name,
    i.code,
    rr.capital_amount,
    rr.net_bonus,
    rr.referral_code,
    rr.created_at,
    COALESCE(i.invested_date, i.pay_date, i.created_at::DATE)
  FROM public.referral_rewards rr
  JOIN public.profiles p ON p.user_id = rr.referred_user_id
  LEFT JOIN public.investments i ON i.id = rr.investment_id
  WHERE rr.referrer_user_id = auth.uid()
  ORDER BY COALESCE(i.invested_date, i.pay_date, i.created_at::DATE) DESC NULLS LAST,
           rr.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_referral_history() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_referral_history() TO authenticated;
