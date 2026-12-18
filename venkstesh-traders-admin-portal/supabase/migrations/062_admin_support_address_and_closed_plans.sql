ALTER TABLE public.admin_portal_settings
  ADD COLUMN IF NOT EXISTS support_address TEXT NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION public.admin_get_support_address()
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required.'; END IF;
  RETURN COALESCE((SELECT support_address FROM public.admin_portal_settings WHERE id = 1), '');
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_support_address(p_support_address TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_address TEXT := trim(COALESCE(p_support_address, ''));
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required.'; END IF;
  IF length(v_address) > 500 THEN RAISE EXCEPTION 'Support address is too long.'; END IF;
  UPDATE public.admin_portal_settings SET support_address = v_address, updated_at = now() WHERE id = 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Portal settings are not configured.'; END IF;
  RETURN v_address;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_investor_portal_settings()
RETURNS JSON LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row public.admin_portal_settings%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM public.admin_portal_settings WHERE id = 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Portal settings are not configured.'; END IF;
  RETURN json_build_object(
    'platform_name',v_row.platform_name,'support_email',v_row.support_email,
    'support_phone',v_row.support_phone,'support_address',v_row.support_address,
    'min_investment_amount',v_row.min_investment_amount,
    'max_investment_amount',v_row.max_investment_amount
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_support_address() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_save_support_address(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_support_address() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_support_address(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_investor_portal_settings() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_customer_investment_extras(p_user_id UUID)
RETURNS JSON LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_dates JSON; v_closed BIGINT;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required.'; END IF;
  SELECT COALESCE(json_object_agg(id::text, invested_date), '{}'::JSON)
    INTO v_dates FROM public.investments WHERE user_id = p_user_id;
  SELECT count(*) INTO v_closed FROM public.investments WHERE user_id = p_user_id AND status = 'Closed';
  RETURN json_build_object('invested_dates', COALESCE(v_dates, '{}'::JSON), 'closed_plans', COALESCE(v_closed,0));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_customer_investment_extras(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_customer_investment_extras(UUID) TO anon, authenticated;

