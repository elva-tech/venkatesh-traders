-- Keep customer lists earliest join date first, and preserve that order in the JSON rows.
-- Newest-first remains available when the portal asks for joined_desc.

DO $$
DECLARE
  v_def TEXT;
  v_next TEXT;
BEGIN
  v_def := pg_get_functiondef('public.admin_list_customers(text,text,date,date,text,integer,integer)'::regprocedure);

  v_next := replace(
    v_def,
    'p_sort text DEFAULT ''joined_desc''::text',
    'p_sort text DEFAULT ''joined_asc''::text'
  );
  IF v_next = v_def THEN
    v_next := replace(
      v_def,
      'p_sort TEXT DEFAULT ''joined_desc''',
      'p_sort TEXT DEFAULT ''joined_asc'''
    );
  END IF;
  IF v_next = v_def AND position('joined_asc' in v_def) = 0 THEN
    RAISE EXCEPTION 'admin_list_customers default sort was not updated';
  END IF;
  v_def := v_next;

  v_next := replace(
    v_def,
    'COALESCE((SELECT json_agg(row_to_json(p)) FROM paged p), ''[]''::JSON)',
    'COALESCE((SELECT json_agg(row_to_json(p) ORDER BY CASE WHEN p_sort = ''joined_desc'' THEN p.joined_at END DESC, p.joined_at ASC) FROM paged p), ''[]''::JSON)'
  );
  IF v_next = v_def THEN
    v_next := replace(
      v_def,
      'COALESCE((SELECT json_agg(row_to_json(p)) FROM paged p), ''[]''::json)',
      'COALESCE((SELECT json_agg(row_to_json(p) ORDER BY CASE WHEN p_sort = ''joined_desc'' THEN p.joined_at END DESC, p.joined_at ASC) FROM paged p), ''[]''::json)'
    );
  END IF;
  IF v_next = v_def AND position('json_agg(row_to_json(p) ORDER BY' in v_def) = 0 THEN
    RAISE EXCEPTION 'admin_list_customers row order was not updated';
  END IF;

  EXECUTE v_next;
END;
$$;

NOTIFY pgrst, 'reload schema';
