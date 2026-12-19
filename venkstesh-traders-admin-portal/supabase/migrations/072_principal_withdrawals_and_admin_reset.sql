-- Withdrawals are principal only. Earnings are credited separately.
-- Admin withdrawal creation uses the signed-in portal session.
-- Admin password reset is authorized by an OTP sent to the fixed recovery phone.

CREATE OR REPLACE FUNCTION public.validate_withdrawal_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_principal NUMERIC(15, 2);
  v_open_full_count INTEGER;
  v_open_partial_sum NUMERIC(15, 2);
  v_available_principal NUMERIC(15, 2);
BEGIN
  IF NEW.withdrawal_amount IS NULL OR NEW.withdrawal_amount <= 0 THEN
    RAISE EXCEPTION 'Withdrawal amount must be greater than zero.';
  END IF;

  SELECT fund_amount
  INTO v_principal
  FROM public.investments
  WHERE id = NEW.investment_id
    AND user_id = NEW.user_id
    AND status = 'Active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active investment not found for withdrawal.';
  END IF;

  IF NEW.withdrawal_amount > v_principal THEN
    RAISE EXCEPTION 'Withdrawal amount cannot exceed the investment principal.';
  END IF;

  SELECT COUNT(*)
  INTO v_open_full_count
  FROM public.withdrawals
  WHERE investment_id = NEW.investment_id
    AND status IN ('Processing', 'Approved')
    AND strategy = 'full';

  IF v_open_full_count > 0 THEN
    RAISE EXCEPTION 'A full withdrawal request is already open for this fund. Wait for it to be rejected before requesting again.';
  END IF;

  SELECT COALESCE(SUM(withdrawal_amount), 0)
  INTO v_open_partial_sum
  FROM public.withdrawals
  WHERE investment_id = NEW.investment_id
    AND status = 'Processing'
    AND strategy = 'partial';

  v_available_principal := v_principal - v_open_partial_sum;

  IF NEW.strategy = 'partial' THEN
    IF NEW.withdrawal_amount > v_available_principal THEN
      RAISE EXCEPTION 'Withdrawal amount exceeds available principal for this fund (₹%).',
        to_char(GREATEST(v_available_principal, 0), 'FM9999999990.00');
    END IF;

    IF NEW.withdrawal_amount >= v_principal THEN
      RAISE EXCEPTION 'Use full withdrawal to withdraw the entire principal.';
    END IF;
  ELSE
    IF v_open_partial_sum > 0 THEN
      RAISE EXCEPTION 'Clear or wait for open partial withdrawal requests before requesting a full withdrawal.';
    END IF;

    IF ABS(NEW.withdrawal_amount - v_principal) > 0.01 THEN
      RAISE EXCEPTION 'Full withdrawal amount must equal the investment principal.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_withdrawal_settlement(
  p_strategy TEXT,
  p_withdrawal_amount NUMERIC,
  p_total_earnings NUMERIC,
  p_tds_percent NUMERIC,
  p_stored_net NUMERIC
)
RETURNS JSON
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_amount NUMERIC := COALESCE(p_withdrawal_amount, 0);
  v_net NUMERIC(15, 2);
  v_tds NUMERIC(15, 2);
BEGIN
  IF p_stored_net IS NOT NULL THEN
    v_net := p_stored_net;
    v_tds := GREATEST(ROUND(v_amount - v_net, 2), 0);
  ELSE
    -- Principal withdrawals are paid in full. Interest TDS is taken when earnings are credited.
    v_tds := 0;
    v_net := GREATEST(ROUND(v_amount, 2), 0);
  END IF;

  RETURN json_build_object('tds_amount', v_tds, 'net_payout', v_net);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_portal_session_username(p_token TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_username TEXT;
BEGIN
  SELECT username INTO v_username
  FROM private.admin_portal_sessions
  WHERE token = NULLIF(COALESCE(p_token, ''), '')
    AND expires_at > now();
  IF v_username IS NULL THEN
    RAISE EXCEPTION 'Sign in again to continue.';
  END IF;
  RETURN v_username;
END;
$$;

DROP FUNCTION IF EXISTS public.admin_list_active_investments(UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.admin_create_withdrawal(TEXT, TEXT, UUID, UUID, TEXT, NUMERIC);

CREATE OR REPLACE FUNCTION public.admin_list_active_investments(
  p_token TEXT,
  p_user_id UUID
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_investment UUID;
BEGIN
  PERFORM public.admin_portal_session_username(p_token);
  FOR v_investment IN
    SELECT id FROM public.investments WHERE user_id = p_user_id AND status = 'Active'
  LOOP
    PERFORM public.process_investment_interest(v_investment);
  END LOOP;

  RETURN COALESCE((
    SELECT json_agg(json_build_object(
      'id', i.id,
      'code', COALESCE(NULLIF(i.request_id, ''), i.code),
      'name', i.name,
      'fund_amount', i.fund_amount,
      'invested_date', i.invested_date,
      'available_principal', GREATEST(i.fund_amount - COALESCE(open_partial.amount, 0), 0),
      'bank_account_id', i.bank_account_id,
      'bank_name', ba.bank_name,
      'account_number', ba.account_number
    ) ORDER BY i.created_at DESC)
    FROM public.investments i
    LEFT JOIN public.bank_accounts ba ON ba.id = i.bank_account_id AND ba.user_id = i.user_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(w.withdrawal_amount), 0) AS amount
      FROM public.withdrawals w
      WHERE w.investment_id = i.id
        AND w.status = 'Processing'
        AND w.strategy = 'partial'
    ) open_partial ON TRUE
    WHERE i.user_id = p_user_id AND i.status = 'Active'
  ), '[]'::JSON);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_create_withdrawal(
  p_token TEXT,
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
DECLARE
  v_inv public.investments%ROWTYPE;
  v_row public.withdrawals%ROWTYPE;
  v_amount NUMERIC(15, 2);
BEGIN
  PERFORM public.admin_portal_session_username(p_token);
  IF p_strategy NOT IN ('full', 'partial') THEN
    RAISE EXCEPTION 'Choose full or partial withdrawal.';
  END IF;

  PERFORM public.process_investment_interest(p_investment_id);
  SELECT * INTO v_inv FROM public.investments
  WHERE id = p_investment_id AND user_id = p_user_id AND status = 'Active'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected active investment was not found.';
  END IF;

  v_amount := CASE WHEN p_strategy = 'full' THEN v_inv.fund_amount ELSE p_withdrawal_amount END;
  IF v_amount > v_inv.fund_amount THEN
    RAISE EXCEPTION 'Withdrawal amount cannot exceed the investment principal.';
  END IF;

  INSERT INTO public.withdrawals(user_id, investment_id, bank_account_id, status, withdrawal_amount, strategy, net_payout)
  VALUES (p_user_id, v_inv.id, v_inv.bank_account_id, 'Processing', v_amount, p_strategy, v_amount)
  RETURNING * INTO v_row;

  RETURN json_build_object(
    'id', v_row.id,
    'request_id', v_row.request_id,
    'status', v_row.status,
    'withdrawal_amount', v_row.withdrawal_amount,
    'strategy', v_row.strategy
  );
END;
$$;

CREATE TABLE IF NOT EXISTS private.admin_password_resets (
  token_hash TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
REVOKE ALL ON TABLE private.admin_password_resets FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_store_password_reset(p_token_hash TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service access required.';
  END IF;
  DELETE FROM private.admin_password_resets WHERE expires_at < now();
  INSERT INTO private.admin_password_resets (token_hash, expires_at)
  VALUES (p_token_hash, now() + interval '10 minutes');
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_complete_password_reset(
  p_token_hash TEXT,
  p_new_password TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service access required.';
  END IF;
  IF char_length(COALESCE(p_new_password, '')) < 4 THEN
    RAISE EXCEPTION 'New password must be at least 4 characters.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM private.admin_password_resets
    WHERE token_hash = p_token_hash AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Password reset not authorized. Verify OTP first or request a new code.';
  END IF;

  UPDATE public.admin_portal_users
  SET password = p_new_password,
      password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
      updated_at = now()
  WHERE id = 1;

  DELETE FROM private.admin_password_resets WHERE token_hash = p_token_hash;
  DELETE FROM private.admin_portal_sessions;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_portal_session_username(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_list_active_investments(TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_store_password_reset(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_complete_password_reset(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_active_investments(TEXT, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_store_password_reset(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_complete_password_reset(TEXT, TEXT) TO service_role;
