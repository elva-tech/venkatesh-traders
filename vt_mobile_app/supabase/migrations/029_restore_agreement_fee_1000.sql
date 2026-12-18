-- Restore the agreement fee for new payment attempts to ₹1,000.
-- Keep ₹1 valid for historical test attempts so their payment callbacks can
-- still be verified against the amount saved on each attempt.
ALTER TABLE public.investment_payment_attempts
  ALTER COLUMN fee_amount SET DEFAULT 1000;

ALTER TABLE public.investment_payment_attempts
  DROP CONSTRAINT IF EXISTS investment_payment_attempts_fee_amount_check;

ALTER TABLE public.investment_payment_attempts
  ADD CONSTRAINT investment_payment_attempts_fee_amount_check
  CHECK (fee_amount IN (1, 1000));
