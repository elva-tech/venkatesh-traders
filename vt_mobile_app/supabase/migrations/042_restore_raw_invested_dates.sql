-- Restore invested dates that were stored as the payout-cycle date.
-- Raw dates come from the Agreement Fees sheet, and from the Tax FD date
-- or withdraw Loan Date when those records agree. Payout day and pay date
-- stay on the existing cycle.

ALTER TABLE public.investments DISABLE TRIGGER investments_apply_payout_cycle;

UPDATE public.investments AS i
SET invested_date = v.raw_date,
    updated_at = NOW()
FROM (
  VALUES
    ('INV-000205', DATE '2024-05-01', DATE '2024-04-29'),
    ('INV-000206', DATE '2024-05-01', DATE '2024-05-04'),
    ('INV-000211', DATE '2025-02-01', DATE '2025-01-30'),
    ('INV-000212', DATE '2025-02-01', DATE '2025-01-30'),
    ('INV-000213', DATE '2025-03-01', DATE '2025-02-25'),
    ('INV-000214', DATE '2025-03-01', DATE '2025-02-25'),
    ('INV-000218', DATE '2025-06-20', DATE '2025-06-25'),
    ('INV-000324', DATE '2024-12-01', DATE '2024-11-27'),
    ('INV-000381', DATE '2024-12-01', DATE '2024-11-29'),
    ('INV-000383', DATE '2025-01-01', DATE '2024-12-31'),
    ('INV-000386', DATE '2025-03-01', DATE '2025-02-28'),
    ('INV-000391', DATE '2025-07-01', DATE '2025-06-30'),
    ('INV-000504', DATE '2024-08-10', DATE '2024-08-05'),
    ('INV-000505', DATE '2024-08-10', DATE '2024-08-09'),
    ('INV-000606', DATE '2024-08-10', DATE '2024-08-01')
) AS v(code, previous_date, raw_date)
WHERE i.code = v.code
  AND i.invested_date = v.previous_date;

ALTER TABLE public.investments ENABLE TRIGGER investments_apply_payout_cycle;
