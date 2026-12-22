-- Let the admin portal confirm a saved login token before receipt upload or view.

CREATE OR REPLACE FUNCTION public.admin_portal_validate_session(p_token TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, private
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM private.admin_portal_sessions
    WHERE token = NULLIF(COALESCE(p_token, ''), '')
      AND expires_at > now()
  );
$$;

REVOKE ALL ON FUNCTION public.admin_portal_validate_session(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_portal_validate_session(TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
