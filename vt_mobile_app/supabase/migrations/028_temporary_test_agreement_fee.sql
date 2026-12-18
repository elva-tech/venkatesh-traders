-- Temporary test fee. Keep 1000 valid for existing attempts made before this
-- migration; new attempts default to ₹1 while the temporary test is enabled.
ALTER TABLE public.investment_payment_attempts
  ALTER COLUMN fee_amount SET DEFAULT 1;

ALTER TABLE public.investment_payment_attempts
  DROP CONSTRAINT IF EXISTS investment_payment_attempts_fee_amount_check;

ALTER TABLE public.investment_payment_attempts
  ADD CONSTRAINT investment_payment_attempts_fee_amount_check
  CHECK (fee_amount IN (1, 1000));
