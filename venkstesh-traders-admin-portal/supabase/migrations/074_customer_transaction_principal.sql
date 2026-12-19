-- Customer-details transactions show principal only.
-- Interest stays on the Earnings tab. Historical full withdrawals stored
-- principal plus interest in the ledger amount; display the investment principal.

CREATE OR REPLACE FUNCTION public.admin_get_customer_details(p_user_id UUID)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile JSON;
  v_nominee JSON;
  v_banks JSON;
  v_investments JSON;
  v_transactions JSON;
  v_active_count BIGINT;
  v_total_invested NUMERIC(15, 2);
  v_returns NUMERIC(15, 2);
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  SELECT json_build_object(
    'user_id', c.user_id,
    'customer_id', c.customer_id,
    'full_name', p.full_name,
    'mobile_number', p.mobile_number,
    'email_address', p.email_address,
    'date_of_birth', p.date_of_birth,
    'address', p.address,
    'pan_number', k.pan_number,
    'aadhaar_number', NULLIF(k.aadhaar_number, '000000000000')
  )
  INTO v_profile
  FROM public.customers c
  INNER JOIN public.profiles p ON p.user_id = c.user_id
  LEFT JOIN public.kyc_documents k ON k.user_id = c.user_id
  WHERE c.user_id = p_user_id;

  IF v_profile IS NULL THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  SELECT json_build_object(
    'id', n.id,
    'nominee_name', n.nominee_name,
    'relationship', n.relationship,
    'nominee_aadhaar', NULLIF(n.nominee_aadhaar, '000000000000'),
    'nominee_pan', to_jsonb(n)->>'nominee_pan',
    'nominee_mobile', to_jsonb(n)->>'nominee_mobile'
  )
  INTO v_nominee
  FROM public.nominees n
  WHERE n.user_id = p_user_id
  ORDER BY n.created_at ASC
  LIMIT 1;

  SELECT
    COUNT(*) FILTER (WHERE i.status = 'Active'),
    COALESCE(SUM(i.fund_amount) FILTER (WHERE i.status = 'Active'), 0),
    COALESCE(SUM(i.total_earnings) FILTER (WHERE i.status IN ('Active', 'Closed')), 0)
  INTO v_active_count, v_total_invested, v_returns
  FROM public.investments i
  WHERE i.user_id = p_user_id;

  SELECT COALESCE(json_agg(bank_row ORDER BY is_primary DESC, created_at ASC), '[]'::JSON)
  INTO v_banks
  FROM (
    SELECT
      json_build_object(
        'id', ba.id,
        'bank_name', ba.bank_name,
        'account_number', ba.account_number,
        'ifsc_code', ba.ifsc_code,
        'account_type', ba.account_type,
        'is_primary', ba.is_primary,
        'account_holder_name', COALESCE(to_jsonb(ba)->>'account_holder_name', ''),
        'branch_name', COALESCE(to_jsonb(ba)->>'branch_name', '')
      ) AS bank_row,
      ba.is_primary,
      ba.created_at
    FROM public.bank_accounts ba
    WHERE ba.user_id = p_user_id
  ) banks;

  SELECT COALESCE(json_agg(inv_row ORDER BY created_at DESC), '[]'::JSON)
  INTO v_investments
  FROM (
    SELECT
      json_build_object(
        'id', i.id,
        'code', i.code,
        'plan_name', i.name,
        'fund_amount', i.fund_amount,
        'status', i.status,
        'bank_account_id', i.bank_account_id,
        'created_at', i.created_at
      ) AS inv_row,
      i.created_at
    FROM public.investments i
    WHERE i.user_id = p_user_id
      AND i.status IN ('Pending', 'Under Review', 'Active')
  ) invs;

  SELECT COALESCE(json_agg(txn_row ORDER BY sort_date DESC, sort_ts DESC), '[]'::JSON)
  INTO v_transactions
  FROM (
    SELECT
      json_build_object(
        'id', t.id,
        'occurred_on', t.transaction_date,
        'transaction_type', t.transaction_type,
        'amount', CASE
          WHEN t.transaction_type = 'withdrawal' THEN
            CASE
              WHEN lower(COALESCE(w.strategy, 'full')) = 'full'
                THEN COALESCE(i.fund_amount, w.withdrawal_amount, t.amount)
              ELSE COALESCE(w.withdrawal_amount, t.amount)
            END
          WHEN t.transaction_type = 'instant_credit'
            THEN COALESCE(i.fund_amount, t.amount)
          ELSE t.amount
        END,
        'status', 'Completed'
      ) AS txn_row,
      t.transaction_date::TIMESTAMPTZ AS sort_date,
      t.created_at AS sort_ts
    FROM public.transactions t
    LEFT JOIN public.withdrawals w
      ON t.transaction_type = 'withdrawal'
     AND t.source_type = 'withdrawal'
     AND t.source_id = w.id
    LEFT JOIN public.investments i
      ON i.id = COALESCE(t.investment_id, w.investment_id)
    WHERE t.user_id = p_user_id

    UNION ALL

    SELECT
      json_build_object(
        'id', w.id,
        'occurred_on', w.requested_on,
        'transaction_type', 'withdrawal',
        'amount', CASE
          WHEN lower(COALESCE(w.strategy, 'full')) = 'full'
            THEN COALESCE(i.fund_amount, w.withdrawal_amount)
          ELSE COALESCE(w.withdrawal_amount, 0)
        END,
        'status', 'Pending'
      ) AS txn_row,
      w.requested_on::TIMESTAMPTZ AS sort_date,
      w.created_at AS sort_ts
    FROM public.withdrawals w
    LEFT JOIN public.investments i ON i.id = w.investment_id
    WHERE w.user_id = p_user_id
      AND w.status IN ('Processing', 'Approved')
      AND NOT EXISTS (
        SELECT 1
        FROM public.transactions t
        WHERE t.source_type = 'withdrawal'
          AND t.source_id = w.id
      )
  ) ledger;

  RETURN json_build_object(
    'profile', v_profile,
    'nominee', v_nominee,
    'account_active', COALESCE(v_active_count, 0) > 0,
    'summary', json_build_object(
      'total_invested', COALESCE(v_total_invested, 0),
      'active_plans', COALESCE(v_active_count, 0),
      'returns_earned', COALESCE(v_returns, 0)
    ),
    'banks', v_banks,
    'investments', v_investments,
    'transactions', v_transactions
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_customer_details(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_customer_details(UUID) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
