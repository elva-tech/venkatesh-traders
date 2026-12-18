-- This portal uses its own username/password login rather than Supabase Auth.
-- All portal RPCs therefore run as anon/authenticated at the Supabase layer.
-- The client has explicitly chosen a single-admin-role model (no role distinctions).
-- The web UI still requires login; this function lets its RPCs treat callers as admins.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT TRUE;
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;
