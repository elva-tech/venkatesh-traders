-- Track agreement-fee checkout independently from investment principal.
-- An investment is created only by complete_investment_payment after the
-- payment gateway has verified a captured payment.

CREATE TABLE IF NOT EXISTS public.investment_payment_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  request_key UUID NOT NULL,
  request_payload JSONB NOT NULL,
  fee_amount NUMERIC(15, 2) NOT NULL DEFAULT 1000 CHECK (fee_amount = 1000),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status TEXT NOT NULL DEFAULT 'creating'
    CHECK (status IN ('creating', 'created', 'paid', 'failed')),
  razorpay_order_id TEXT UNIQUE,
  razorpay_payment_id TEXT UNIQUE,
  investment_id UUID UNIQUE REFERENCES public.investments (id),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, request_key)
);

CREATE INDEX IF NOT EXISTS idx_investment_payment_attempts_user_status
  ON public.investment_payment_attempts (user_id, status, created_at DESC);

-- A repeated submission with a fresh client key must not create a second open
-- order for the same titled request while a previous attempt is unresolved.
CREATE UNIQUE INDEX IF NOT EXISTS idx_investment_payment_attempts_one_open_title
  ON public.investment_payment_attempts (user_id, lower(request_payload->>'title'))
  WHERE status IN ('creating', 'created');

ALTER TABLE public.investment_payment_attempts ENABLE ROW LEVEL SECURITY;

-- Customers must not be able to bypass payment or alter principal/fee values
-- with direct PostgREST writes. Edge Functions use service_role for the
-- verified insert; the admin portal also continues to use its service role.
DROP POLICY IF EXISTS "investments_insert_own" ON public.investments;
DROP POLICY IF EXISTS "investments_update_own" ON public.investments;
REVOKE INSERT, UPDATE ON public.investments FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS investment_payment_attempts_select_own
  ON public.investment_payment_attempts;
CREATE POLICY investment_payment_attempts_select_own
  ON public.investment_payment_attempts FOR SELECT
  USING (auth.uid() = user_id);

REVOKE ALL ON public.investment_payment_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.investment_payment_attempts TO authenticated;
GRANT ALL ON public.investment_payment_attempts TO service_role;

CREATE OR REPLACE FUNCTION public.complete_investment_payment(
  p_attempt_id UUID,
  p_payment_id TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempt public.investment_payment_attempts%ROWTYPE;
  v_investment_id UUID;
  v_payload JSONB;
BEGIN
  SELECT * INTO v_attempt
  FROM public.investment_payment_attempts
  WHERE id = p_attempt_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment attempt not found.';
  END IF;

  IF v_attempt.investment_id IS NOT NULL THEN
    IF v_attempt.razorpay_payment_id = p_payment_id THEN
      RETURN v_attempt.investment_id;
    END IF;
    RAISE EXCEPTION 'Payment attempt has already been completed.';
  END IF;

  IF v_attempt.status NOT IN ('creating', 'created') THEN
    RAISE EXCEPTION 'Payment attempt is not payable.';
  END IF;

  IF p_payment_id IS NULL OR trim(p_payment_id) = '' THEN
    RAISE EXCEPTION 'Payment ID is required.';
  END IF;

  v_payload := v_attempt.request_payload;

  INSERT INTO public.investments (
    user_id,
    name,
    detail_subtitle,
    fund_amount,
    current_value,
    bank_account_id,
    nominee_id,
    pay_date,
    referral_code,
    agreement_charges,
    status,
    interest_rate,
    tds_percent,
    total_earnings,
    tds_deducted_amount,
    completed_interest_periods
  ) VALUES (
    v_attempt.user_id,
    v_payload->>'title',
    v_payload->>'title',
    (v_payload->>'fund_amount')::NUMERIC(15,2),
    (v_payload->>'fund_amount')::NUMERIC(15,2),
    (v_payload->>'bank_account_id')::UUID,
    (v_payload->>'nominee_id')::UUID,
    (v_payload->>'pay_date')::DATE,
    NULLIF(v_payload->>'referral_code', ''),
    v_attempt.fee_amount,
    'Pending',
    0.05,
    0.10,
    0,
    0,
    0
  ) RETURNING id INTO v_investment_id;

  UPDATE public.investment_payment_attempts
  SET status = 'paid',
      razorpay_payment_id = p_payment_id,
      investment_id = v_investment_id,
      updated_at = NOW()
  WHERE id = p_attempt_id;

  RETURN v_investment_id;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_investment_payment(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_investment_payment(UUID, TEXT) TO service_role;
