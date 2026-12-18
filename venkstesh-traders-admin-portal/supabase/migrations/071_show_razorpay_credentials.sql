-- Let a signed-in admin read the saved Razorpay key, secret, and webhook secret.
-- The public settings RPC stays masked. A login session token is required to read them.
-- Supabase function secrets are still the fallback when no credential row exists, and
-- those secrets cannot be displayed from the database.

CREATE TABLE IF NOT EXISTS private.admin_portal_sessions (
  token TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

REVOKE ALL ON TABLE private.admin_portal_sessions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_portal_login(
  p_username TEXT,
  p_password TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_row public.admin_portal_users%ROWTYPE;
  v_token TEXT;
BEGIN
  IF NULLIF(trim(COALESCE(p_username, '')), '') IS NULL
     OR NULLIF(COALESCE(p_password, ''), '') IS NULL THEN
    RAISE EXCEPTION 'Username and password are required.';
  END IF;

  SELECT * INTO v_row
  FROM public.admin_portal_users
  WHERE lower(username) = lower(trim(p_username))
  LIMIT 1;

  IF NOT FOUND
     OR v_row.password_hash IS DISTINCT FROM extensions.crypt(p_password, v_row.password_hash) THEN
    RAISE EXCEPTION 'Invalid username or password.';
  END IF;

  DELETE FROM private.admin_portal_sessions WHERE expires_at < now();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO private.admin_portal_sessions (token, username, expires_at)
  VALUES (v_token, v_row.username, now() + interval '12 hours');

  RETURN json_build_object(
    'ok', true,
    'username', v_row.username,
    'token', v_token
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_portal_logout(p_token TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  DELETE FROM private.admin_portal_sessions
  WHERE token = NULLIF(COALESCE(p_token, ''), '');
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_razorpay_credentials(p_token TEXT)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_row private.razorpay_credentials%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM private.admin_portal_sessions
    WHERE token = NULLIF(COALESCE(p_token, ''), '')
      AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Sign in again to view Razorpay credentials.';
  END IF;

  SELECT * INTO v_row FROM private.razorpay_credentials WHERE id = 1;
  IF NOT FOUND THEN
    RETURN json_build_object(
      'configured', false,
      'key_id', '',
      'key_secret', '',
      'webhook_secret', '',
      'merchant_id', ''
    );
  END IF;

  RETURN json_build_object(
    'configured', true,
    'key_id', v_row.key_id,
    'key_secret', v_row.key_secret,
    'webhook_secret', COALESCE(v_row.webhook_secret, ''),
    'merchant_id', COALESCE(v_row.merchant_id, '')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_portal_login(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_portal_logout(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_get_razorpay_credentials(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_portal_login(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_portal_logout(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_razorpay_credentials(TEXT) TO anon, authenticated;
