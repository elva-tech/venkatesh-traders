-- Serialize final investment creation by customer and case-insensitive title.
-- The Edge Function performs an early check; this transaction-level check is
-- the final guard against concurrent retries/payment callbacks.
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
  v_title TEXT;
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
  v_title := lower(btrim(v_payload->>'title'));
  PERFORM pg_advisory_xact_lock(hashtextextended(v_attempt.user_id::TEXT || ':' || v_title, 0));

  IF EXISTS (
    SELECT 1
    FROM public.investments i
    WHERE i.user_id = v_attempt.user_id
      AND lower(btrim(i.name)) = v_title
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'DUPLICATE_INVESTMENT_TITLE';
  END IF;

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
