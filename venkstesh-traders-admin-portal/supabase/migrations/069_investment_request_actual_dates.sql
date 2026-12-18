-- Return the investment's actual start date separately from request creation time.
CREATE OR REPLACE FUNCTION public.admin_list_investment_requests(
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
  WITH inv AS (
    SELECT
      i.id,
      'investment'::TEXT AS kind,
      i.code,
      i.request_id,
      i.name AS plan_name,
      i.fund_amount,
      NULL::NUMERIC AS increment_amount,
      NULL::TEXT AS mode,
      NULL::TEXT AS agreement_id,
      i.status::TEXT AS status,
      i.created_at,
      i.invested_date::DATE AS invested_date,
      p.full_name AS customer_name,
      c.customer_id
    FROM public.investments i
    INNER JOIN public.profiles p ON p.user_id = i.user_id
    LEFT JOIN public.customers c ON c.user_id = i.user_id
    WHERE (
      v_search IS NULL
      OR COALESCE(i.request_id, '') ILIKE '%' || v_search || '%'
      OR COALESCE(i.code, '') ILIKE '%' || v_search || '%'
      OR p.full_name ILIKE '%' || v_search || '%'
      OR COALESCE(c.customer_id, '') ILIKE '%' || v_search || '%'
      OR i.name ILIKE '%' || v_search || '%'
    )
    AND CASE v_filter
      WHEN 'pending' THEN i.status = 'Pending'
      WHEN 'under_review' THEN i.status = 'Under Review'
      WHEN 'approved' THEN i.status IN ('Active', 'Closed')
      WHEN 'rejected' THEN i.status = 'Rejected'
      ELSE TRUE
    END
  ),
  ren AS (
    SELECT
      r.id,
      'renewal'::TEXT AS kind,
      i.code,
      COALESCE(r.agreement_id, i.request_id) AS request_id,
      CASE WHEN r.mode = 'increase' THEN 'Agreement Renewal · Increase'
           ELSE 'Agreement Renewal · Same Amount' END AS plan_name,
      CASE WHEN r.mode = 'increase'
           THEN COALESCE(r.current_amount, 0) + COALESCE(r.increment_amount, 0)
           ELSE COALESCE(r.current_amount, i.fund_amount, 0) END AS fund_amount,
      r.increment_amount,
      r.mode,
      r.agreement_id,
      r.status::TEXT AS status,
      r.created_at,
      COALESCE(NULLIF(to_jsonb(r)->>'renewal_start_date', '')::DATE, i.invested_date::DATE) AS invested_date,
      p.full_name AS customer_name,
      COALESCE(r.customer_id, c.customer_id) AS customer_id
    FROM public.agreement_renewal_requests r
    INNER JOIN public.investments i ON i.id = r.investment_id
    INNER JOIN public.profiles p ON p.user_id = r.user_id
    LEFT JOIN public.customers c ON c.user_id = r.user_id
    WHERE (
      v_search IS NULL
      OR COALESCE(r.agreement_id, '') ILIKE '%' || v_search || '%'
      OR COALESCE(i.code, '') ILIKE '%' || v_search || '%'
      OR p.full_name ILIKE '%' || v_search || '%'
      OR COALESCE(r.customer_id, c.customer_id, '') ILIKE '%' || v_search || '%'
      OR COALESCE(i.name, '') ILIKE '%' || v_search || '%'
    )
    AND CASE v_filter
      WHEN 'pending' THEN r.status = 'Pending'
      WHEN 'under_review' THEN FALSE
      WHEN 'approved' THEN r.status = 'Approved'
      WHEN 'rejected' THEN r.status = 'Rejected'
      ELSE TRUE
    END
  ),
  base AS (
    SELECT * FROM inv
    UNION ALL
    SELECT * FROM ren
  ),
  paged AS (
    SELECT * FROM base ORDER BY created_at DESC LIMIT v_limit OFFSET v_offset
  )
  SELECT
    (SELECT COUNT(*) FROM base),
    COALESCE((
      SELECT json_agg(json_build_object(
        'id', p.id,
        'kind', p.kind,
        'code', p.code,
        'request_id', p.request_id,
        'plan_name', p.plan_name,
        'fund_amount', p.fund_amount,
        'increment_amount', p.increment_amount,
        'mode', p.mode,
        'agreement_id', p.agreement_id,
        'status', p.status,
        'created_at', p.created_at,
        'invested_date', p.invested_date,
        'customer_name', p.customer_name,
        'customer_id', p.customer_id
      ) ORDER BY p.created_at DESC)
      FROM paged p
    ), '[]'::JSON)
  INTO v_total, v_rows;

  RETURN json_build_object('rows', v_rows, 'total', COALESCE(v_total, 0), 'limit', v_limit, 'offset', v_offset);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_investment_requests(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_investment_requests(TEXT, TEXT, INTEGER, INTEGER) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
