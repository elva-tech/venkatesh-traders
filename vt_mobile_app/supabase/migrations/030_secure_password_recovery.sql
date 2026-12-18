-- Secure mobile OTP password recovery.
-- The app must never be able to update auth.users passwords through an RPC.

REVOKE EXECUTE ON FUNCTION public.complete_password_recovery(text, text)
  FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.password_reset_authorizations_v2 (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  authorized_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.password_reset_authorizations_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.password_reset_authorizations_v2 FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.password_reset_authorizations_v2 TO service_role;

CREATE INDEX IF NOT EXISTS idx_password_reset_authorizations_v2_expiry
  ON public.password_reset_authorizations_v2 (authorized_until);

CREATE OR REPLACE FUNCTION public.get_password_reset_profile_by_mobile(p_mobile text)
RETURNS TABLE (user_id uuid, mobile_number text, email_address text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.user_id, p.mobile_number, p.email_address
  FROM public.profiles AS p
  WHERE length(regexp_replace(coalesce(p_mobile, ''), '[^0-9]', '', 'g')) >= 10
    AND right(regexp_replace(coalesce(p.mobile_number, ''), '[^0-9]', '', 'g'), 10)
      = right(regexp_replace(coalesce(p_mobile, ''), '[^0-9]', '', 'g'), 10);
$$;

REVOKE ALL ON FUNCTION public.get_password_reset_profile_by_mobile(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_password_reset_profile_by_mobile(text)
  TO service_role;

COMMENT ON TABLE public.password_reset_authorizations_v2 IS
  'Short-lived, single-use reset authorization with a hashed client-bound random token, written and consumed only by the OTP Edge Function.';
COMMENT ON FUNCTION public.get_password_reset_profile_by_mobile(text) IS
  'Service-role-only lookup for password recovery; Edge Function rejects ambiguous mobile matches.';
