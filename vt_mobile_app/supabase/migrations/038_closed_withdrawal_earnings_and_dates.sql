-- Closed investments that were imported with zero interest periods.
-- Babu's withdraw-sheet dates are blank, so the paid dates already stored stay.
-- Those paid dates match the tax-month counts: 8, 4, and 3.
-- The withdrawal ledger date was the import day, because the paid trigger used requested_on.
-- Pooja H chavan and Kalavathi C have withdraw-sheet dates, and their periods were left at 0.
-- Firoze Ahamed INV-000604 is a second copy of the still-open 1 Dec 2025 investment.
-- Antony and both Renukamma rows still have no withdrawal date, so they are unchanged.

BEGIN;

CREATE OR REPLACE FUNCTION public.create_withdrawal_transaction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  plan_code TEXT;
BEGIN
  IF NEW.status = 'Paid'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    SELECT code
    INTO plan_code
    FROM public.investments
    WHERE id = NEW.investment_id;

    INSERT INTO public.transactions (
      user_id,
      transaction_type,
      amount,
      investment_id,
      investment_plan_id,
      reference_id,
      transaction_date,
      source_type,
      source_id
    )
    VALUES (
      NEW.user_id,
      'withdrawal',
      COALESCE(NEW.net_payout, NEW.withdrawal_amount),
      NEW.investment_id,
      COALESCE(plan_code, '—'),
      NULL,
      COALESCE(
        (NEW.status_date AT TIME ZONE 'UTC')::DATE,
        NEW.requested_on,
        CURRENT_DATE
      ),
      'withdrawal',
      NEW.id
    )
    ON CONFLICT (source_type, source_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

UPDATE public.investments i
SET
  interest_rate = 0.050000,
  yield_rate = '5% p.m.',
  pay_date = DATE '2026-01-01',
  updated_at = now()
WHERE i.code = 'INV-000608'
  AND i.fund_amount = 100000
  AND i.invested_date = DATE '2025-12-01'
  AND i.interest_rate = 0.045000;

UPDATE public.investments i
SET
  completed_interest_periods = s.periods,
  total_earnings = s.earnings,
  tds_deducted_amount = s.tds,
  current_value = i.fund_amount + s.earnings,
  earned_interest = s.earned_display,
  tds_deducted = s.tds_display,
  net_earned = s.earned_display,
  yield_rate = '5% p.m.',
  updated_at = now()
FROM (
  VALUES
    ('INV-000603', 8, 18000.00, 2000.00, '₹18,000', '₹2,000'),
    ('INV-000608', 4, 18000.00, 2000.00, '₹18,000', '₹2,000'),
    ('INV-000600', 3, 54000.00, 6000.00, '₹54,000', '₹6,000'),
    ('INV-000606', 12, 270000.00, 30000.00, '₹2,70,000', '₹30,000'),
    ('INV-000607', 7, 31500.00, 3500.00, '₹31,500', '₹3,500')
) AS s(code, periods, earnings, tds, earned_display, tds_display)
WHERE i.code = s.code
  AND i.status = 'Closed'
  AND i.completed_interest_periods = 0;

UPDATE public.transactions t
SET transaction_date = w.status_date::date
FROM public.withdrawals w
JOIN public.investments i ON i.id = w.investment_id
WHERE t.source_type = 'withdrawal'
  AND t.source_id = w.id
  AND w.status = 'Paid'
  AND i.code IN ('INV-000600', 'INV-000603', 'INV-000608')
  AND t.transaction_date IS DISTINCT FROM w.status_date::date;

DELETE FROM public.investments i
WHERE i.code = 'INV-000604'
  AND i.status = 'Closed'
  AND i.fund_amount = 100000
  AND i.invested_date = DATE '2025-12-01'
  AND i.completed_interest_periods = 0
  AND NOT EXISTS (SELECT 1 FROM public.withdrawals w WHERE w.investment_id = i.id)
  AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.investment_id = i.id)
  AND EXISTS (
    SELECT 1
    FROM public.investments live
    WHERE live.user_id = i.user_id
      AND live.code = 'INV-000331'
      AND live.status = 'Active'
      AND live.fund_amount = 100000
      AND live.invested_date = DATE '2025-12-01'
  );

COMMIT;
