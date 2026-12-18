-- Admin requested a displayable password field on the single admin credential row.
ALTER TABLE public.admin_portal_users ADD COLUMN IF NOT EXISTS password TEXT;

-- The live admin password is stored in the database and is not kept in this file.
UPDATE public.admin_portal_users
SET password = 'change-me',
    password_hash = extensions.crypt('change-me', extensions.gen_salt('bf')),
    updated_at = NOW()
WHERE id = 1
  AND password IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_portal_users WHERE id = 1) THEN
    RAISE EXCEPTION 'Admin credential row 1 is missing.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_portal_get_password(p_username TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_password TEXT;
BEGIN
  IF NULLIF(trim(COALESCE(p_username, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Username is required.';
  END IF;
  SELECT password INTO v_password
  FROM public.admin_portal_users
  WHERE lower(username) = lower(trim(p_username))
  LIMIT 1;
  IF v_password IS NULL THEN RAISE EXCEPTION 'Current password is unavailable.'; END IF;
  RETURN v_password;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_portal_update_credentials(
  p_username TEXT,
  p_current_password TEXT,
  p_new_username TEXT,
  p_new_password TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_row public.admin_portal_users%ROWTYPE;
  v_new_username TEXT := NULLIF(trim(COALESCE(p_new_username, '')), '');
  v_new_password TEXT := NULLIF(COALESCE(p_new_password, ''), '');
BEGIN
  IF NULLIF(trim(COALESCE(p_username, '')), '') IS NULL THEN RAISE EXCEPTION 'Current username is required.'; END IF;
  IF NULLIF(COALESCE(p_current_password, ''), '') IS NULL THEN RAISE EXCEPTION 'Current password is required.'; END IF;
  IF v_new_username IS NULL AND v_new_password IS NULL THEN RAISE EXCEPTION 'Enter a new username or password.'; END IF;
  IF v_new_username IS NOT NULL AND v_new_username !~ '^[A-Za-z0-9._-]{3,32}$' THEN
    RAISE EXCEPTION 'Username must be 3–32 characters and use only letters, numbers, dots, underscores, or hyphens.';
  END IF;
  IF v_new_password IS NOT NULL AND char_length(v_new_password) < 4 THEN RAISE EXCEPTION 'New password must be at least 4 characters.'; END IF;
  IF v_new_password IS NOT NULL AND v_new_password = p_current_password THEN RAISE EXCEPTION 'New password must be different from the current password.'; END IF;

  SELECT * INTO v_row FROM public.admin_portal_users
  WHERE lower(username) = lower(trim(p_username)) LIMIT 1;
  IF NOT FOUND OR v_row.password_hash IS DISTINCT FROM extensions.crypt(p_current_password, v_row.password_hash) THEN
    RAISE EXCEPTION 'Current username or password is incorrect.';
  END IF;
  IF v_new_username IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.admin_portal_users WHERE id <> v_row.id AND lower(username) = lower(v_new_username)
  ) THEN RAISE EXCEPTION 'That username is already in use.'; END IF;

  UPDATE public.admin_portal_users
  SET username = COALESCE(v_new_username, v_row.username),
      password = CASE WHEN v_new_password IS NULL THEN v_row.password ELSE v_new_password END,
      password_hash = CASE WHEN v_new_password IS NULL THEN v_row.password_hash
                           ELSE extensions.crypt(v_new_password, extensions.gen_salt('bf')) END,
      updated_at = NOW()
  WHERE id = v_row.id;
  RETURN json_build_object('ok', true, 'username', COALESCE(v_new_username, v_row.username));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_portal_change_password(
  p_username TEXT,
  p_old_password TEXT,
  p_new_password TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_row public.admin_portal_users%ROWTYPE;
BEGIN
  IF NULLIF(trim(COALESCE(p_username, '')), '') IS NULL THEN RAISE EXCEPTION 'Username is required.'; END IF;
  IF NULLIF(COALESCE(p_old_password, ''), '') IS NULL THEN RAISE EXCEPTION 'Current password is required.'; END IF;
  IF NULLIF(COALESCE(p_new_password, ''), '') IS NULL THEN RAISE EXCEPTION 'New password is required.'; END IF;
  IF char_length(p_new_password) < 4 THEN RAISE EXCEPTION 'New password must be at least 4 characters.'; END IF;
  IF p_new_password = p_old_password THEN RAISE EXCEPTION 'New password must be different from the current password.'; END IF;
  SELECT * INTO v_row FROM public.admin_portal_users WHERE lower(username) = lower(trim(p_username)) LIMIT 1;
  IF NOT FOUND OR v_row.password_hash IS DISTINCT FROM extensions.crypt(p_old_password, v_row.password_hash) THEN
    RAISE EXCEPTION 'Current password is incorrect.';
  END IF;
  UPDATE public.admin_portal_users
  SET password = p_new_password,
      password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
      updated_at = NOW()
  WHERE id = v_row.id;
  RETURN json_build_object('ok', true, 'username', v_row.username);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_portal_get_password(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_portal_update_credentials(TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_portal_change_password(TEXT,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_portal_get_password(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_portal_update_credentials(TEXT,TEXT,TEXT,TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_portal_change_password(TEXT,TEXT,TEXT) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
