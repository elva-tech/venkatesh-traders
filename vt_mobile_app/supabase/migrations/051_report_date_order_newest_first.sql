-- Report sheets follow the displayed date, newest first.

DO $$
DECLARE
  v_def TEXT;
  v_next TEXT;
BEGIN
  v_def := pg_get_functiondef('public.admin_report_sheet_investments(date,date)'::regprocedure);
  v_next := replace(v_def, 'json_agg(row_obj ORDER BY created_at DESC)', 'json_agg(row_obj ORDER BY invested_date DESC NULLS LAST, created_at DESC)');
  v_next := replace(v_next, E'i.created_at\r\n    FROM public.investments i', E'i.created_at,\r\n      i.invested_date\r\n    FROM public.investments i');
  IF position(E'i.created_at,\r\n      i.invested_date' in v_next) = 0 THEN
    v_next := replace(v_next, E'i.created_at\n    FROM public.investments i', E'i.created_at,\n      i.invested_date\n    FROM public.investments i');
  END IF;
  IF v_next = v_def OR position('invested_date DESC NULLS LAST' in v_next) = 0 OR position('i.invested_date' in v_next) = 0 THEN
    RAISE EXCEPTION 'admin_report_sheet_investments date order was not updated';
  END IF;
  EXECUTE v_next;

  v_def := pg_get_functiondef('public.admin_report_sheet_payouts(date,date)'::regprocedure);
  v_next := replace(v_def, 'ORDER BY payout_date ASC, customer_name ASC, plan_no ASC', 'ORDER BY payout_date DESC, customer_name ASC, plan_no ASC');
  IF v_next = v_def THEN
    RAISE EXCEPTION 'admin_report_sheet_payouts date order was not updated';
  END IF;
  EXECUTE v_next;
END;
$$;

NOTIFY pgrst, 'reload schema';
