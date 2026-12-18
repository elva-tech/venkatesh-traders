-- Keep Razorpay secrets server-side and let authenticated portal admins rotate accounts.
-- The current admin portal uses a custom username/password table; credentials are verified
-- here and secrets are never returned to the browser.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS private.razorpay_credentials (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  key_id TEXT NOT NULL,
  key_secret TEXT NOT NULL,
  webhook_secret TEXT,
  merchant_id TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON private.razorpay_credentials FROM PUBLIC, anon, authenticated;

-- Preserve existing non-placeholder values once, then remove them from the exposed
-- public settings row. The webhook secret remains sourced from Supabase Secrets until
-- the admin configures it in Settings.
INSERT INTO private.razorpay_credentials (id, key_id, key_secret, merchant_id)
SELECT 1, s.api_key, s.api_secret, COALESCE(s.merchant_id, '')
FROM public.admin_portal_settings s
WHERE s.id = 1
  AND NULLIF(trim(s.api_key), '') IS NOT NULL
  AND NULLIF(trim(s.api_secret), '') IS NOT NULL
  AND s.api_key NOT ILIKE '%xxxx%'
  AND s.api_secret NOT ILIKE '%xxxx%'
ON CONFLICT (id) DO NOTHING;

UPDATE public.admin_portal_settings
SET api_key = '', api_secret = '', updated_at = now()
WHERE id = 1;

CREATE OR REPLACE FUNCTION public.admin_get_portal_settings()
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_row public.admin_portal_settings%ROWTYPE;
  v_key TEXT;
BEGIN
  SELECT * INTO v_row FROM public.admin_portal_settings WHERE id = 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Portal settings are not configured.'; END IF;
  SELECT key_id INTO v_key FROM private.razorpay_credentials WHERE id = 1;

  RETURN json_build_object(
    'platform_name', v_row.platform_name,
    'support_email', v_row.support_email,
    'support_phone', v_row.support_phone,
    'support_address', v_row.support_address,
    'default_currency', v_row.default_currency,
    'min_investment_amount', v_row.min_investment_amount,
    'max_investment_amount', v_row.max_investment_amount,
    'gateway_provider', v_row.gateway_provider,
    'merchant_id', COALESCE((SELECT merchant_id FROM private.razorpay_credentials WHERE id = 1), v_row.merchant_id),
    'gateway_configured', v_key IS NOT NULL,
    'api_key_masked', CASE WHEN v_key IS NULL THEN '' ELSE left(v_key, 9) || '••••••••' END,
    'max_single_transaction', v_row.max_single_transaction,
    'daily_transfer_limit', v_row.daily_transfer_limit,
    'updated_at', v_row.updated_at
  );
END;
$$;

-- Recreate this RPC with the same signature, ignore legacy key arguments, and never
-- return a secret. Credential changes go through admin_save_razorpay_credentials.
CREATE OR REPLACE FUNCTION public.admin_save_portal_settings(
  p_platform_name TEXT,
  p_support_email TEXT,
  p_support_phone TEXT,
  p_default_currency TEXT,
  p_min_investment_amount NUMERIC,
  p_max_investment_amount NUMERIC,
  p_gateway_provider TEXT,
  p_merchant_id TEXT,
  p_api_key TEXT,
  p_api_secret TEXT,
  p_max_single_transaction NUMERIC,
  p_daily_transfer_limit NUMERIC
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_row public.admin_portal_settings%ROWTYPE;
BEGIN
  IF NULLIF(trim(COALESCE(p_platform_name, '')), '') IS NULL THEN RAISE EXCEPTION 'Platform name is required.'; END IF;
  IF NULLIF(trim(COALESCE(p_support_email, '')), '') IS NULL THEN RAISE EXCEPTION 'Support email is required.'; END IF;
  IF NULLIF(trim(COALESCE(p_support_phone, '')), '') IS NULL THEN RAISE EXCEPTION 'Support phone is required.'; END IF;
  IF NULLIF(trim(COALESCE(p_default_currency, '')), '') IS NULL THEN RAISE EXCEPTION 'Default currency is required.'; END IF;
  IF p_min_investment_amount IS NULL OR p_min_investment_amount <= 0 THEN RAISE EXCEPTION 'Minimum investment amount must be greater than zero.'; END IF;
  IF p_max_investment_amount IS NULL OR p_max_investment_amount < p_min_investment_amount THEN RAISE EXCEPTION 'Maximum investment must be greater than or equal to the minimum.'; END IF;
  IF p_max_single_transaction IS NULL OR p_max_single_transaction <= 0 THEN RAISE EXCEPTION 'Max single transaction must be greater than zero.'; END IF;
  IF p_daily_transfer_limit IS NULL OR p_daily_transfer_limit < p_max_single_transaction THEN RAISE EXCEPTION 'Daily transfer limit must be greater than or equal to max single transaction.'; END IF;

  INSERT INTO public.admin_portal_settings (
    id, platform_name, support_email, support_phone, default_currency,
    min_investment_amount, max_investment_amount, gateway_provider, merchant_id,
    api_key, api_secret, max_single_transaction, daily_transfer_limit, updated_at
  ) VALUES (
    1, trim(p_platform_name), lower(trim(p_support_email)), trim(p_support_phone),
    upper(trim(p_default_currency)), p_min_investment_amount, p_max_investment_amount,
    COALESCE(NULLIF(trim(p_gateway_provider), ''), 'Razorpay'),
    COALESCE(trim(p_merchant_id), ''), '', '', p_max_single_transaction,
    p_daily_transfer_limit, now()
  )
  ON CONFLICT (id) DO UPDATE SET
    platform_name = EXCLUDED.platform_name,
    support_email = EXCLUDED.support_email,
    support_phone = EXCLUDED.support_phone,
    default_currency = EXCLUDED.default_currency,
    min_investment_amount = EXCLUDED.min_investment_amount,
    max_investment_amount = EXCLUDED.max_investment_amount,
    gateway_provider = EXCLUDED.gateway_provider,
    max_single_transaction = EXCLUDED.max_single_transaction,
    daily_transfer_limit = EXCLUDED.daily_transfer_limit,
    api_key = '', api_secret = '', updated_at = now()
  RETURNING * INTO v_row;

  RETURN json_build_object(
    'platform_name',v_row.platform_name,'support_email',v_row.support_email,
    'support_phone',v_row.support_phone,'support_address',v_row.support_address,
    'default_currency',v_row.default_currency,'min_investment_amount',v_row.min_investment_amount,
    'max_investment_amount',v_row.max_investment_amount,'gateway_provider',v_row.gateway_provider,
    'merchant_id',v_row.merchant_id,'gateway_configured',EXISTS(SELECT 1 FROM private.razorpay_credentials WHERE id=1),
    'api_key_masked',COALESCE((SELECT left(key_id,9)||'••••••••' FROM private.razorpay_credentials WHERE id=1),''),
    'api_key','','api_secret','','max_single_transaction',v_row.max_single_transaction,
    'daily_transfer_limit',v_row.daily_transfer_limit,'updated_at',v_row.updated_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_razorpay_credentials(
  p_username TEXT,
  p_password TEXT,
  p_key_id TEXT,
  p_key_secret TEXT,
  p_webhook_secret TEXT,
  p_merchant_id TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_admin public.admin_portal_users%ROWTYPE;
  v_key TEXT := trim(COALESCE(p_key_id, ''));
  v_secret TEXT := COALESCE(p_key_secret, '');
  v_webhook TEXT := COALESCE(p_webhook_secret, '');
  v_open BIGINT;
BEGIN
  SELECT * INTO v_admin FROM public.admin_portal_users
  WHERE lower(username) = lower(trim(COALESCE(p_username,''))) LIMIT 1;
  IF NOT FOUND OR v_admin.password_hash IS DISTINCT FROM extensions.crypt(COALESCE(p_password,''), v_admin.password_hash) THEN
    RAISE EXCEPTION 'Admin username or password is incorrect.';
  END IF;
  IF v_key !~ '^rzp_live_[A-Za-z0-9]+$' OR length(v_secret) < 8 THEN
    RAISE EXCEPTION 'Enter a live Razorpay key ID and its API secret.';
  END IF;
  IF NULLIF(v_webhook, '') IS NULL THEN
    RAISE EXCEPTION 'Enter the webhook signing secret configured for this Razorpay account.';
  END IF;

  -- Serialize account switches with the creation of active payment attempts.
  PERFORM pg_advisory_xact_lock(574839201);
  SELECT count(*) INTO v_open FROM public.investment_payment_attempts
  WHERE status IN ('creating','created')
     OR failure_reason IN ('duplicate_title_payment_refund_pending','superseded_unpaid_order');
  IF v_open > 0 AND EXISTS (
    SELECT 1 FROM private.razorpay_credentials
    WHERE id=1 AND (
      key_id IS DISTINCT FROM v_key OR
      key_secret IS DISTINCT FROM v_secret OR
      webhook_secret IS DISTINCT FROM NULLIF(v_webhook,'')
    )
  ) THEN
    RAISE EXCEPTION 'Cannot switch Razorpay accounts while % investment payment attempt(s) are unresolved. Resolve them first.', v_open;
  END IF;

  INSERT INTO private.razorpay_credentials(id,key_id,key_secret,webhook_secret,merchant_id,updated_at)
  VALUES (1,v_key,v_secret,NULLIF(v_webhook,''),COALESCE(trim(p_merchant_id),''),now())
  ON CONFLICT (id) DO UPDATE SET
    key_id=EXCLUDED.key_id,key_secret=EXCLUDED.key_secret,
    webhook_secret=COALESCE(EXCLUDED.webhook_secret,private.razorpay_credentials.webhook_secret),
    merchant_id=EXCLUDED.merchant_id,updated_at=now();
  UPDATE public.admin_portal_settings
  SET gateway_provider='Razorpay',merchant_id=COALESCE(trim(p_merchant_id),''),api_key='',api_secret='',updated_at=now()
  WHERE id=1;

  RETURN json_build_object('configured',true,'key_id_masked',left(v_key,9)||'••••••••');
END;
$$;

CREATE OR REPLACE FUNCTION public.lock_open_payment_attempt_gateway()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IN ('creating','created') THEN
    PERFORM pg_advisory_xact_lock_shared(574839201);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lock_open_payment_attempt_gateway ON public.investment_payment_attempts;
CREATE TRIGGER trg_lock_open_payment_attempt_gateway
BEFORE INSERT OR UPDATE OF status ON public.investment_payment_attempts
FOR EACH ROW EXECUTE FUNCTION public.lock_open_payment_attempt_gateway();

-- Require the custom admin login credentials for portal-setting writes as well.
CREATE OR REPLACE FUNCTION public.admin_save_portal_settings_secure(
  p_admin_username TEXT,
  p_admin_password TEXT,
  p_platform_name TEXT,
  p_support_email TEXT,
  p_support_phone TEXT,
  p_support_address TEXT,
  p_default_currency TEXT,
  p_min_investment_amount NUMERIC,
  p_max_investment_amount NUMERIC,
  p_gateway_provider TEXT,
  p_merchant_id TEXT,
  p_api_key TEXT,
  p_api_secret TEXT,
  p_max_single_transaction NUMERIC,
  p_daily_transfer_limit NUMERIC
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE v_admin public.admin_portal_users%ROWTYPE; v_saved JSON; v_address TEXT := trim(COALESCE(p_support_address,''));
BEGIN
  SELECT * INTO v_admin FROM public.admin_portal_users
  WHERE lower(username)=lower(trim(COALESCE(p_admin_username,''))) LIMIT 1;
  IF NOT FOUND OR v_admin.password_hash IS DISTINCT FROM extensions.crypt(COALESCE(p_admin_password,''),v_admin.password_hash) THEN
    RAISE EXCEPTION 'Admin username or password is incorrect.';
  END IF;
  IF length(v_address)>500 THEN RAISE EXCEPTION 'Support address is too long.'; END IF;
  v_saved := public.admin_save_portal_settings(
    p_platform_name,p_support_email,p_support_phone,p_default_currency,
    p_min_investment_amount,p_max_investment_amount,p_gateway_provider,p_merchant_id,
    '', '', p_max_single_transaction,p_daily_transfer_limit
  );
  UPDATE public.admin_portal_settings SET support_address=v_address,updated_at=now() WHERE id=1;
  RETURN (v_saved::JSONB || jsonb_build_object('support_address',v_address))::JSON;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reset_portal_settings_secure(
  p_admin_username TEXT,
  p_admin_password TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE v_admin public.admin_portal_users%ROWTYPE;
BEGIN
  SELECT * INTO v_admin FROM public.admin_portal_users
  WHERE lower(username)=lower(trim(COALESCE(p_admin_username,''))) LIMIT 1;
  IF NOT FOUND OR v_admin.password_hash IS DISTINCT FROM extensions.crypt(COALESCE(p_admin_password,''),v_admin.password_hash) THEN
    RAISE EXCEPTION 'Admin username or password is incorrect.';
  END IF;
  PERFORM public.admin_reset_portal_settings();
  UPDATE public.admin_portal_settings SET support_address='',updated_at=now() WHERE id=1;
  RETURN public.admin_get_portal_settings();
END;
$$;

CREATE OR REPLACE FUNCTION public.internal_get_razorpay_credentials()
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = private, public
AS $$
DECLARE v_row private.razorpay_credentials%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(),'') <> 'service_role' THEN RAISE EXCEPTION 'Service access required.'; END IF;
  SELECT * INTO v_row FROM private.razorpay_credentials WHERE id=1;
  IF NOT FOUND THEN RETURN '{}'::JSON; END IF;
  RETURN json_build_object('key_id',v_row.key_id,'key_secret',v_row.key_secret,
    'webhook_secret',v_row.webhook_secret,'merchant_id',v_row.merchant_id);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_save_razorpay_credentials(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_save_portal_settings(TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_reset_portal_settings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_save_support_address(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_save_portal_settings_secure(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_reset_portal_settings_secure(TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.internal_get_razorpay_credentials() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_razorpay_credentials(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_portal_settings_secure(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reset_portal_settings_secure(TEXT,TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_get_razorpay_credentials() TO service_role;

-- Admin-generated withdrawal requests use the same validation triggers and ledger
-- behavior as customer requests.
CREATE OR REPLACE FUNCTION public.admin_list_active_investments(
  p_user_id UUID,
  p_admin_username TEXT,
  p_admin_password TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_admin public.admin_portal_users%ROWTYPE; v_investment UUID;
BEGIN
  SELECT * INTO v_admin FROM public.admin_portal_users
  WHERE lower(username)=lower(trim(COALESCE(p_admin_username,''))) LIMIT 1;
  IF NOT FOUND OR v_admin.password_hash IS DISTINCT FROM extensions.crypt(COALESCE(p_admin_password,''),v_admin.password_hash) THEN
    RAISE EXCEPTION 'Admin username or password is incorrect.';
  END IF;
  FOR v_investment IN
    SELECT id FROM public.investments WHERE user_id=p_user_id AND status='Active'
  LOOP
    PERFORM public.process_investment_interest(v_investment);
  END LOOP;
  RETURN COALESCE((
    SELECT json_agg(json_build_object(
      'id',i.id,'code',i.code,'name',i.name,'fund_amount',i.fund_amount,
      'current_value',COALESCE(i.current_value,i.fund_amount+COALESCE(i.total_earnings,0)),
      'bank_account_id',i.bank_account_id,'bank_name',ba.bank_name,
      'account_number',ba.account_number
    ) ORDER BY i.created_at DESC)
    FROM public.investments i
    LEFT JOIN public.bank_accounts ba ON ba.id=i.bank_account_id AND ba.user_id=i.user_id
    WHERE i.user_id=p_user_id AND i.status='Active'
  ),'[]'::JSON);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_create_withdrawal(
  p_admin_username TEXT,
  p_admin_password TEXT,
  p_user_id UUID,
  p_investment_id UUID,
  p_strategy TEXT,
  p_withdrawal_amount NUMERIC
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_inv public.investments%ROWTYPE; v_row public.withdrawals%ROWTYPE; v_admin public.admin_portal_users%ROWTYPE;
BEGIN
  SELECT * INTO v_admin FROM public.admin_portal_users
  WHERE lower(username)=lower(trim(COALESCE(p_admin_username,''))) LIMIT 1;
  IF NOT FOUND OR v_admin.password_hash IS DISTINCT FROM extensions.crypt(COALESCE(p_admin_password,''),v_admin.password_hash) THEN
    RAISE EXCEPTION 'Admin username or password is incorrect.';
  END IF;
  IF p_strategy NOT IN ('full','partial') THEN RAISE EXCEPTION 'Choose full or partial withdrawal.'; END IF;
  PERFORM public.process_investment_interest(p_investment_id);
  SELECT * INTO v_inv FROM public.investments
  WHERE id=p_investment_id AND user_id=p_user_id AND status='Active'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The selected active investment was not found.'; END IF;

  INSERT INTO public.withdrawals(user_id,investment_id,bank_account_id,status,withdrawal_amount,strategy,net_payout)
  VALUES(p_user_id,v_inv.id,v_inv.bank_account_id,'Processing',p_withdrawal_amount,p_strategy,p_withdrawal_amount)
  RETURNING * INTO v_row;
  RETURN json_build_object('id',v_row.id,'request_id',v_row.request_id,'status',v_row.status,
    'withdrawal_amount',v_row.withdrawal_amount,'strategy',v_row.strategy);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_active_investments(UUID,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_create_withdrawal(TEXT,TEXT,UUID,UUID,TEXT,NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_active_investments(UUID,TEXT,TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_withdrawal(TEXT,TEXT,UUID,UUID,TEXT,NUMERIC) TO anon, authenticated;
