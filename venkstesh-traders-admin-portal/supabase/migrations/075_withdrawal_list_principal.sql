-- Withdrawal Requests shows principal only. Interest is credited separately.
-- Historical full withdrawals stored principal plus interest in withdrawal_amount and net_payout.

CREATE OR REPLACE FUNCTION public.admin_list_withdrawals(
  p_filter TEXT DEFAULT 'pending',
  p_search TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 10,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_filter TEXT := lower(COALESCE(p_filter, 'pending'));
  v_search TEXT := NULLIF(trim(COALESCE(p_search, '')), '');
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
  v_offset INTEGER := GREATEST(0, COALESCE(p_offset, 0));
  v_total BIGINT;
  v_rows JSON;
BEGIN
  WITH base AS (
    SELECT
      w.id,
      w.status,
      w.strategy,
      CASE
        WHEN lower(COALESCE(w.strategy, 'full')) = 'full'
          THEN COALESCE(i.fund_amount, w.withdrawal_amount)
        ELSE COALESCE(w.withdrawal_amount, 0)
      END AS principal_amount,
      w.requested_on,
      w.updated_at,
      w.created_at,
      p.full_name AS customer_name,
      i.code AS investment_code,
      i.name AS plan_name,
      i.fund_amount AS available_principal,
      i.tds_percent,
      ba.bank_name,
      ba.account_number,
      COALESCE(p.authorized, FALSE) AS agreement_ok
    FROM public.withdrawals w
    INNER JOIN public.investments i ON i.id = w.investment_id
    INNER JOIN public.profiles p ON p.user_id = w.user_id
    LEFT JOIN public.bank_accounts ba ON ba.id = w.bank_account_id
    WHERE (
        v_search IS NULL
        OR p.full_name ILIKE '%' || v_search || '%'
        OR i.code ILIKE '%' || v_search || '%'
        OR COALESCE(ba.bank_name, '') ILIKE '%' || v_search || '%'
      )
      AND CASE v_filter
        WHEN 'pending' THEN w.status IN ('Processing', 'On Hold')
        WHEN 'approved' THEN w.status IN ('Approved', 'Paid')
        WHEN 'rejected' THEN w.status = 'Rejected'
        ELSE TRUE
      END
  ),
  paged AS (
    SELECT *
    FROM base
    ORDER BY requested_on DESC, created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    (SELECT COUNT(*) FROM base),
    COALESCE(
      (
        SELECT json_agg(json_build_object(
          'id', p.id,
          'status', p.status,
          'strategy', p.strategy,
          'customer_name', p.customer_name,
          'investment_code', p.investment_code,
          'plan_name', p.plan_name,
          'available_principal', p.available_principal,
          'withdrawal_amount', p.principal_amount,
          'tds_amount', 0,
          'tds_percent', p.tds_percent,
          'net_payout', p.principal_amount,
          'bank_name', p.bank_name,
          'account_number', p.account_number,
          'requested_on', p.requested_on,
          'updated_at', p.updated_at,
          'agreement_ok', p.agreement_ok
        ) ORDER BY p.requested_on DESC, p.created_at DESC)
        FROM paged p
      ),
      '[]'::JSON
    )
  INTO v_total, v_rows;

  RETURN json_build_object(
    'rows', v_rows,
    'total', COALESCE(v_total, 0),
    'limit', v_limit,
    'offset', v_offset
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_withdrawals(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_withdrawals(TEXT, TEXT, INTEGER, INTEGER) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
