-- Preserve imported historical agreements when the source branch is unknown.
-- Such agreements can be viewed as "missing" but cannot be used to regenerate
-- a branch-specific agreement document until the real branch is supplied.

ALTER TABLE public.investment_agreements
  DROP CONSTRAINT IF EXISTS investment_agreements_branch_check;

ALTER TABLE public.investment_agreements
  ADD CONSTRAINT investment_agreements_branch_check
  CHECK (branch IN ('ballari', 'raichur', 'missing'));
