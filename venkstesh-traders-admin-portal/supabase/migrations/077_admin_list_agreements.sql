-- Admin Agreements screen: every approved investment agreement, running or expired,
-- with the customer, term, principal, and latest renewal document.

CREATE OR REPLACE FUNCTION public.admin_list_agreements(
  p_filter TEXT DEFAULT 'all',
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
  v_filter TEXT := lower(COALESCE(p_filter, 'all'));
  v_search TEXT := NULLIF(trim(COALESCE(p_search, '')), '');
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
  v_offset INTEGER := GREATEST(0, COALESCE(p_offset, 0));
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
  v_total BIGINT;
  v_rows JSON;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  WITH base AS (
    SELECT
      i.id,
      i.user_id,
      COALESCE(NULLIF(i.request_id, ''), i.code) AS investment_code,
      i.name AS plan_name,
      i.status AS investment_status,
      i.fund_amount,
      i.interest_rate,
      i.tds_percent,
      i.invested_date,
      (COALESCE(i.invested_date, (i.created_at AT TIME ZONE 'Asia/Kolkata')::DATE) + 365) AS agreement_end,
      p.full_name AS customer_name,
      c.customer_id,
      p.mobile_number,
      p.email_address,
      p.address,
      renewal.id AS renewal_id,
      renewal.status AS renewal_status,
      renewal.created_at AS renewal_requested_on,
      renewal.renewal_start_date,
      renewal_doc.id AS renewal_agreement_id,
      original_doc.id AS original_agreement_id,
      original_doc.branch,
      original_doc.agreement_date,
      original_doc.period_from,
      original_doc.period_to,
      original_doc.cheque_no,
      original_doc.cheque_bank_name,
      ba.bank_name,
      ba.account_number,
      ba.ifsc_code,
      n.nominee_name,
      n.relationship AS nominee_relationship
    FROM public.investments i
    INNER JOIN public.profiles p ON p.user_id = i.user_id
    LEFT JOIN public.customers c ON c.user_id = i.user_id
    LEFT JOIN public.bank_accounts ba ON ba.id = i.bank_account_id
    LEFT JOIN LATERAL (
      SELECT nn.nominee_name, nn.relationship
      FROM public.nominees nn
      WHERE nn.user_id = i.user_id
      ORDER BY nn.created_at ASC
      LIMIT 1
    ) n ON TRUE
    LEFT JOIN LATERAL (
      SELECT r.id, r.status, r.created_at, r.renewal_start_date
      FROM public.agreement_renewal_requests r
      WHERE r.investment_id = i.id
      ORDER BY r.created_at DESC
      LIMIT 1
    ) renewal ON TRUE
    LEFT JOIN public.investment_agreements renewal_doc
      ON renewal_doc.renewal_id = renewal.id
    LEFT JOIN public.investment_agreements original_doc
      ON original_doc.investment_id = i.id
     AND original_doc.renewal_id IS NULL
    WHERE i.status IN ('Active', 'Closed')
      AND i.invested_date IS NOT NULL
  ),
  labeled AS (
    SELECT
      base.*,
      CASE
        WHEN base.investment_status = 'Closed' THEN 'closed'
        WHEN base.agreement_end < v_today THEN 'expired'
        ELSE 'running'
      END AS agreement_status,
      (base.agreement_end - v_today) AS renewal_in_days,
      (base.renewal_status = 'Approved') AS renewed
    FROM base
  ),
  filtered AS (
    SELECT *
    FROM labeled
    WHERE (
        v_filter = 'all'
        OR (v_filter = 'running' AND agreement_status = 'running')
        OR (v_filter = 'expired' AND agreement_status = 'expired')
        OR (v_filter = 'closed' AND agreement_status = 'closed')
        OR (v_filter = 'renewed' AND renewed)
      )
      AND (
        v_search IS NULL
        OR customer_name ILIKE '%' || v_search || '%'
        OR COALESCE(customer_id, '') ILIKE '%' || v_search || '%'
        OR COALESCE(investment_code, '') ILIKE '%' || v_search || '%'
        OR COALESCE(mobile_number, '') ILIKE '%' || v_search || '%'
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY invested_date DESC, customer_name
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    (SELECT COUNT(*) FROM filtered),
    COALESCE((
      SELECT json_agg(json_build_object(
        'id', p.id,
        'user_id', p.user_id,
        'investment_code', p.investment_code,
        'plan_name', p.plan_name,
        'investment_status', p.investment_status,
        'agreement_status', p.agreement_status,
        'customer_name', p.customer_name,
        'customer_id', p.customer_id,
        'mobile_number', p.mobile_number,
        'email_address', p.email_address,
        'address', p.address,
        'fund_amount', p.fund_amount,
        'interest_rate', p.interest_rate,
        'tds_percent', p.tds_percent,
        'invested_date', p.invested_date,
        'agreement_end', p.agreement_end,
        'renewal_in_days', p.renewal_in_days,
        'renewed', p.renewed,
        'renewal_id', p.renewal_id,
        'renewal_status', p.renewal_status,
        'renewal_requested_on', p.renewal_requested_on,
        'renewal_start_date', p.renewal_start_date,
        'renewal_agreement_id', p.renewal_agreement_id,
        'original_agreement_id', p.original_agreement_id,
        'branch', p.branch,
        'agreement_date', p.agreement_date,
        'period_from', p.period_from,
        'period_to', p.period_to,
        'cheque_no', p.cheque_no,
        'cheque_bank_name', p.cheque_bank_name,
        'bank_name', p.bank_name,
        'account_number', p.account_number,
        'ifsc_code', p.ifsc_code,
        'nominee_name', p.nominee_name,
        'nominee_relationship', p.nominee_relationship
      ) ORDER BY p.invested_date DESC, p.customer_name)
      FROM paged p
    ), '[]'::JSON)
  INTO v_total, v_rows;

  RETURN json_build_object(
    'rows', v_rows,
    'total', COALESCE(v_total, 0),
    'limit', v_limit,
    'offset', v_offset
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_agreements(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_agreements(TEXT, TEXT, INTEGER, INTEGER) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
