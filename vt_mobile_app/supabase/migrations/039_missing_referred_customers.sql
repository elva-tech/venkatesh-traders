-- Babu is the referred customer on Pooja's three rewards.
-- The yearly 194H formulas showed zero because the withdrawn principals were stored as zero.
-- Commission uses the recorded 1% rate, 2% TDS, and the tax-month counts already on those investments.
-- Renukamma's later referred customers are on the referral sheet and were not imported.
-- Investment referral codes stay empty so the live trigger does not create a second reward.

BEGIN;

INSERT INTO public.referral_rewards (
  referrer_user_id, referred_user_id, investment_id, referral_code,
  capital_amount, referral_rate, gross_bonus, tds_rate, tds_amount, net_bonus, status
)
SELECT
  referrer.user_id,
  investor.user_id,
  i.id,
  referrer_code.referral_code,
  i.fund_amount,
  0.010000,
  s.gross_bonus,
  0.020000,
  s.tds_amount,
  s.net_bonus,
  'Paid'
FROM (
  VALUES
    ('INV-000603', 4000.00, 80.00, 3920.00),
    ('INV-000608', 4000.00, 80.00, 3920.00),
    ('INV-000600', 12000.00, 240.00, 11760.00)
) AS s(code, gross_bonus, tds_amount, net_bonus)
JOIN public.investments i ON i.code = s.code
JOIN public.profiles investor ON investor.user_id = i.user_id AND investor.full_name = 'Babu'
JOIN public.profiles referrer ON referrer.full_name = 'Pooja H chavan'
JOIN public.referral_codes referrer_code ON referrer_code.user_id = referrer.user_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.referral_rewards existing WHERE existing.investment_id = i.id
);

INSERT INTO public.referral_rewards (
  referrer_user_id, referred_user_id, investment_id, referral_code,
  capital_amount, referral_rate, gross_bonus, tds_rate, tds_amount, net_bonus, status
)
SELECT
  referrer.user_id,
  i.user_id,
  i.id,
  referrer_code.referral_code,
  i.fund_amount,
  0.010000,
  s.gross_bonus,
  0.020000,
  s.tds_amount,
  s.net_bonus,
  'Paid'
FROM (
  VALUES
    ('INV-000362', 2000.00, 40.00, 1960.00),
    ('INV-000497', 1000.00, 20.00, 980.00),
    ('INV-000373', 2500.00, 50.00, 2450.00)
) AS s(code, gross_bonus, tds_amount, net_bonus)
JOIN public.investments i ON i.code = s.code
JOIN public.profiles referrer ON referrer.full_name = 'Renukamma'
JOIN public.referral_codes referrer_code ON referrer_code.user_id = referrer.user_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.referral_rewards existing WHERE existing.investment_id = i.id
);

INSERT INTO public.transactions (
  user_id, transaction_type, amount, investment_id, investment_plan_id,
  reference_id, transaction_date, source_type, source_id
)
SELECT
  rr.referrer_user_id,
  'referral_bonus',
  rr.net_bonus,
  rr.investment_id,
  COALESCE(i.code, '—'),
  rr.id::text,
  i.invested_date,
  'referral',
  rr.id
FROM public.referral_rewards rr
JOIN public.investments i ON i.id = rr.investment_id
WHERE i.code IN ('INV-000603', 'INV-000608', 'INV-000600', 'INV-000362', 'INV-000497', 'INV-000373')
ON CONFLICT (source_type, source_id) DO NOTHING;

COMMIT;
