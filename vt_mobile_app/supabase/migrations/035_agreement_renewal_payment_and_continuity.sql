-- Renewal checkout: separate ₹1,000 fee, idempotent order attempts, one pending
-- renewal per investment, and a server-computed gap-free renewal start date.
ALTER TABLE public.agreement_renewal_requests
  ADD COLUMN IF NOT EXISTS renewal_start_date DATE;

CREATE TABLE IF NOT EXISTS public.agreement_renewal_payment_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  investment_id UUID NOT NULL REFERENCES public.investments(id) ON DELETE CASCADE,
  request_key UUID NOT NULL,
  request_payload JSONB NOT NULL,
  fee_amount NUMERIC(15,2) NOT NULL DEFAULT 1000 CHECK (fee_amount = 1000),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status TEXT NOT NULL DEFAULT 'creating' CHECK (status IN ('creating','created','paid','failed')),
  razorpay_order_id TEXT UNIQUE,
  razorpay_payment_id TEXT UNIQUE,
  renewal_request_id UUID UNIQUE REFERENCES public.agreement_renewal_requests(id),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, request_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_renewal_attempt_one_open_per_investment
  ON public.agreement_renewal_payment_attempts(user_id, investment_id)
  WHERE status IN ('creating','created');
CREATE INDEX IF NOT EXISTS idx_renewal_attempts_user_status
  ON public.agreement_renewal_payment_attempts(user_id, status, created_at DESC);

ALTER TABLE public.agreement_renewal_payment_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agreement_renewal_payment_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.agreement_renewal_payment_attempts TO service_role;
REVOKE INSERT, UPDATE, DELETE ON public.agreement_renewal_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.agreement_renewal_requests TO service_role;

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
  INSERT INTO public.agreement_renewal_requests(
    investment_id,user_id,agreement_id,customer_id,current_amount,increment_amount,mode,status,renewal_start_date
  ) VALUES (
    v_inv.id,v_inv.user_id,v_agreement_id,v_customer_id,v_inv.fund_amount,
    NULLIF(v_attempt.request_payload->>'increment_amount','')::NUMERIC,
    v_attempt.request_payload->>'mode','Pending',v_start_date
  ) RETURNING id INTO v_request_id;
  UPDATE public.agreement_renewal_payment_attempts
  SET status='paid', razorpay_payment_id=p_payment_id, renewal_request_id=v_request_id, updated_at=NOW()
  WHERE id=v_attempt.id;
  RETURN v_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_agreement_renewal_payment(UUID,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_agreement_renewal_payment(UUID,TEXT) TO service_role;
NOTIFY pgrst, 'reload schema';
