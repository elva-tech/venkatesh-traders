-- Optional investment payment receipts. Files stay in a private bucket.
-- Customers can upload once. Only the admin receipt function can read them.

ALTER TABLE public.investments
  ADD COLUMN IF NOT EXISTS receipt_path TEXT;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'investment-receipts',
  'investment-receipts',
  FALSE,
  8388608,
  ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic']
)
ON CONFLICT (id) DO UPDATE
SET public = FALSE,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DO $$
DECLARE
  v_def TEXT;
  v_next TEXT;
BEGIN
  v_def := pg_get_functiondef('public.admin_list_investment_requests(text,text,integer,integer)'::regprocedure);

  v_next := replace(
    v_def,
    'i.invested_date::DATE AS invested_date,' || chr(13) || chr(10) || '      p.full_name AS customer_name,',
    'i.invested_date::DATE AS invested_date,' || chr(13) || chr(10) || '      i.receipt_path,' || chr(13) || chr(10) || '      p.full_name AS customer_name,'
  );
  IF v_next = v_def THEN
    v_next := replace(
      v_def,
      'i.invested_date::DATE AS invested_date,' || chr(10) || '      p.full_name AS customer_name,',
      'i.invested_date::DATE AS invested_date,' || chr(10) || '      i.receipt_path,' || chr(10) || '      p.full_name AS customer_name,'
    );
  END IF;
  IF v_next = v_def THEN
    RAISE EXCEPTION 'Could not add receipt_path to investment request rows';
  END IF;
  v_def := v_next;

  v_next := replace(
    v_def,
    'AS invested_date,' || chr(13) || chr(10) || '      p.full_name AS customer_name,' || chr(13) || chr(10) || '      COALESCE(r.customer_id, c.customer_id) AS customer_id',
    'AS invested_date,' || chr(13) || chr(10) || '      NULL::TEXT AS receipt_path,' || chr(13) || chr(10) || '      p.full_name AS customer_name,' || chr(13) || chr(10) || '      COALESCE(r.customer_id, c.customer_id) AS customer_id'
  );
  IF v_next = v_def THEN
    v_next := replace(
      v_def,
      'AS invested_date,' || chr(10) || '      p.full_name AS customer_name,' || chr(10) || '      COALESCE(r.customer_id, c.customer_id) AS customer_id',
      'AS invested_date,' || chr(10) || '      NULL::TEXT AS receipt_path,' || chr(10) || '      p.full_name AS customer_name,' || chr(10) || '      COALESCE(r.customer_id, c.customer_id) AS customer_id'
    );
  END IF;
  IF v_next = v_def THEN
    RAISE EXCEPTION 'Could not add receipt_path to renewal request rows';
  END IF;
  v_def := v_next;

  v_next := replace(
    v_def,
    '''customer_id'', p.customer_id',
    '''customer_id'', p.customer_id,' || chr(13) || chr(10) || '        ''has_receipt'', p.kind = ''investment'' AND NULLIF(p.receipt_path, '''') IS NOT NULL'
  );
  IF v_next = v_def THEN
    RAISE EXCEPTION 'Could not add has_receipt to the investment request list';
  END IF;

  EXECUTE v_next;
END;
$$;

NOTIFY pgrst, 'reload schema';
