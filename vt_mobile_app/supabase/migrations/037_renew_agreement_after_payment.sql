-- After the ₹1,000 renewal fee is captured, renew the agreement immediately.
-- The renewed term still starts the day after the previous 365-day end date.

CREATE OR REPLACE FUNCTION public.complete_agreement_renewal_payment(
  p_attempt_id UUID,
  p_payment_id TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempt public.agreement_renewal_payment_attempts%ROWTYPE;
  v_inv public.investments%ROWTYPE;
  v_customer_id TEXT;
  v_request_id UUID;
  v_agreement_id TEXT;
  v_start_date DATE;
  v_new_principal NUMERIC(14,2);
BEGIN
  SELECT * INTO v_attempt
  FROM public.agreement_renewal_payment_attempts
  WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Renewal payment attempt not found.'; END IF;
  IF v_attempt.renewal_request_id IS NOT NULL THEN
    IF v_attempt.razorpay_payment_id = p_payment_id THEN RETURN v_attempt.renewal_request_id; END IF;
    RAISE EXCEPTION 'Renewal payment attempt has already been completed.';
  END IF;
  IF v_attempt.status NOT IN ('creating','created') THEN RAISE EXCEPTION 'Renewal payment attempt is not payable.'; END IF;
  IF NULLIF(trim(p_payment_id),'') IS NULL THEN RAISE EXCEPTION 'Payment ID is required.'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_attempt.investment_id::TEXT, 0));
  SELECT * INTO v_inv FROM public.investments
  WHERE id = v_attempt.investment_id AND user_id = v_attempt.user_id FOR UPDATE;
  IF NOT FOUND OR v_inv.status <> 'Active' THEN RAISE EXCEPTION 'Renewable active investment not found.'; END IF;
  IF EXISTS (SELECT 1 FROM public.agreement_renewal_requests r
             WHERE r.investment_id = v_inv.id AND r.status = 'Pending') THEN
    RAISE EXCEPTION 'PENDING_RENEWAL_EXISTS';
  END IF;
  SELECT c.customer_id INTO v_customer_id FROM public.customers c WHERE c.user_id = v_inv.user_id;
  IF NULLIF(trim(v_customer_id),'') IS NULL THEN RAISE EXCEPTION 'Customer ID not found.'; END IF;

  v_start_date := COALESCE(v_inv.invested_date, (v_inv.created_at AT TIME ZONE 'Asia/Kolkata')::DATE) + 366;
  v_agreement_id := COALESCE(NULLIF(regexp_replace(COALESCE(v_inv.code,''), '^.*?(\d+)\s*$', '\1'), COALESCE(v_inv.code,'')), NULLIF(v_inv.request_id,''), left(v_inv.id::TEXT,8));

  IF v_attempt.request_payload->>'mode' = 'increase' THEN
    IF COALESCE(NULLIF(v_attempt.request_payload->>'increment_amount','')::NUMERIC, 0) <= 0 THEN
      RAISE EXCEPTION 'Increase renewal requires a positive increment amount.';
    END IF;
    v_new_principal := ROUND(COALESCE(v_inv.fund_amount, 0) + (v_attempt.request_payload->>'increment_amount')::NUMERIC, 2);
  ELSE
    v_new_principal := COALESCE(v_inv.fund_amount, 0);
  END IF;

  INSERT INTO public.agreement_renewal_requests(
    investment_id, user_id, agreement_id, customer_id, current_amount, increment_amount, mode, status, renewal_start_date
  ) VALUES (
    v_inv.id, v_inv.user_id, v_agreement_id, v_customer_id, v_inv.fund_amount,
    NULLIF(v_attempt.request_payload->>'increment_amount','')::NUMERIC,
    COALESCE(v_attempt.request_payload->>'mode', 'same_amount'), 'Pending', v_start_date
  ) RETURNING id INTO v_request_id;

  PERFORM public.process_investment_interest(v_inv.id);
  SELECT * INTO v_inv FROM public.investments WHERE id = v_attempt.investment_id FOR UPDATE;

  UPDATE public.investments SET
    fund_amount = v_new_principal,
    invested_date = v_start_date,
    completed_interest_periods = 0,
    current_value = v_new_principal + COALESCE(total_earnings, 0),
    updated_at = NOW()
  WHERE id = v_inv.id AND status = 'Active';

  UPDATE public.agreement_renewal_requests
  SET status = 'Approved', updated_at = NOW()
  WHERE id = v_request_id;

  UPDATE public.agreement_renewal_payment_attempts
  SET status = 'paid', razorpay_payment_id = p_payment_id, renewal_request_id = v_request_id, updated_at = NOW()
  WHERE id = v_attempt.id;

  RETURN v_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_agreement_renewal_payment(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_agreement_renewal_payment(UUID, TEXT) TO service_role;
NOTIFY pgrst, 'reload schema';
