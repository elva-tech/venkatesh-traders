-- Allow an admin to change the local portal username after confirming the current password.
-- Apply this migration in the Supabase SQL Editor before deploying the portal update.

CREATE OR REPLACE FUNCTION public.admin_portal_change_username(
  p_username TEXT,
  p_password TEXT,
  p_new_username TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_row public.admin_portal_users%ROWTYPE;
  v_new_username TEXT := trim(COALESCE(p_new_username, ''));
BEGIN
  IF NULLIF(trim(COALESCE(p_username, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Current username is required.';
  END IF;
  IF NULLIF(COALESCE(p_password, ''), '') IS NULL THEN
    RAISE EXCEPTION 'Current password is required.';
  END IF;
  IF v_new_username !~ '^[A-Za-z0-9._-]{3,32}$' THEN
    RAISE EXCEPTION 'Username must be 3–32 characters and use only letters, numbers, dots, underscores, or hyphens.';
  END IF;

  SELECT * INTO v_row
  FROM public.admin_portal_users
  WHERE lower(username) = lower(trim(p_username))
  LIMIT 1;

  IF NOT FOUND
     OR v_row.password_hash IS DISTINCT FROM extensions.crypt(p_password, v_row.password_hash) THEN
    RAISE EXCEPTION 'Current username or password is incorrect.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.admin_portal_users
    WHERE id <> v_row.id AND lower(username) = lower(v_new_username)
  ) THEN
    RAISE EXCEPTION 'That username is already in use.';
  END IF;

  UPDATE public.admin_portal_users
  SET username = v_new_username, updated_at = NOW()
  WHERE id = v_row.id;

  RETURN json_build_object('ok', true, 'username', v_new_username);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_portal_change_username(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_portal_change_username(TEXT, TEXT, TEXT) TO anon, authenticated;
