-- Interest continues after an agreement expires.
-- A withdrawal is allowed only while the 365-day agreement is still current.
-- Agreement end date is invested_date + 365 days. Expiry starts the next day.

CREATE OR REPLACE FUNCTION public.investment_agreement_expired(p_investment_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT (COALESCE(i.invested_date, (i.created_at AT TIME ZONE 'Asia/Kolkata')::DATE) + 365)
        < (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE
      FROM public.investments i
      WHERE i.id = p_investment_id
    ),
    FALSE
  );
$$;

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

  IF public.investment_agreement_expired(NEW.investment_id) THEN
    RAISE EXCEPTION 'Renew the agreement before withdrawing.';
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

  IF public.investment_agreement_expired(v_inv.id) THEN
    RAISE EXCEPTION 'Renew the agreement before withdrawing.';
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

REVOKE ALL ON FUNCTION public.investment_agreement_expired(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.investment_agreement_expired(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
