-- Closing an investment marks its agreement documents closed.
-- The agreement rows stay in place. Closing does not delete them or mark them expired.

ALTER TABLE public.investment_agreements
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'investment_agreements_status_check'
      AND conrelid = 'public.investment_agreements'::regclass
  ) THEN
    ALTER TABLE public.investment_agreements
      ADD CONSTRAINT investment_agreements_status_check
      CHECK (status IN ('active', 'closed'));
  END IF;
END $$;

UPDATE public.investment_agreements AS agreement
SET status = 'closed',
    updated_at = NOW()
FROM public.investments AS investment
WHERE agreement.investment_id = investment.id
  AND investment.status = 'Closed'
  AND agreement.status IS DISTINCT FROM 'closed';

CREATE OR REPLACE FUNCTION public.mark_agreements_closed_with_investment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'Closed' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    UPDATE public.investment_agreements
    SET status = 'closed',
        updated_at = NOW()
    WHERE investment_id = NEW.id
      AND status IS DISTINCT FROM 'closed';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_agreements_closed_with_investment() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_mark_agreements_closed_with_investment ON public.investments;
CREATE TRIGGER trg_mark_agreements_closed_with_investment
  AFTER INSERT OR UPDATE OF status ON public.investments
  FOR EACH ROW
  EXECUTE FUNCTION public.mark_agreements_closed_with_investment();

CREATE OR REPLACE FUNCTION public.mark_new_agreement_closed_if_investment_closed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.investments
    WHERE id = NEW.investment_id
      AND status = 'Closed'
  ) THEN
    NEW.status := 'closed';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_new_agreement_closed_if_investment_closed() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_mark_new_agreement_closed_if_investment_closed ON public.investment_agreements;
CREATE TRIGGER trg_mark_new_agreement_closed_if_investment_closed
  BEFORE INSERT OR UPDATE OF investment_id ON public.investment_agreements
  FOR EACH ROW
  EXECUTE FUNCTION public.mark_new_agreement_closed_if_investment_closed();
