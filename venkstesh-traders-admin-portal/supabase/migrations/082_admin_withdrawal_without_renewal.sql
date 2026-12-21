-- Admin withdrawals are not blocked by an expired agreement.
-- The monthly request window stays on customer withdrawal requests only.

CREATE OR REPLACE FUNCTION public.validate_withdrawal_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_principal NUMERIC(15, 2);
  v_invested_date DATE;
  v_open_full_count INTEGER;
  v_open_partial_sum NUMERIC(15, 2);
  v_available_principal NUMERIC(15, 2);
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
BEGIN
  IF NEW.withdrawal_amount IS NULL OR NEW.withdrawal_amount <= 0 THEN
    RAISE EXCEPTION 'Withdrawal amount must be greater than zero.';
  END IF;

  SELECT fund_amount, COALESCE(invested_date, (created_at AT TIME ZONE 'Asia/Kolkata')::DATE)
  INTO v_principal, v_invested_date
  FROM public.investments
  WHERE id = NEW.investment_id
    AND user_id = NEW.user_id
    AND status = 'Active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active investment not found for withdrawal.';
  END IF;

  IF current_setting('app.admin_withdrawal', true) IS DISTINCT FROM 'on'
     AND NOT public.withdrawal_request_window_open(v_invested_date, v_today) THEN
    RAISE EXCEPTION '%', public.withdrawal_request_window_message(v_invested_date, v_today);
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

  v_amount := CASE WHEN p_strategy = 'full' THEN v_inv.fund_amount ELSE p_withdrawal_amount END;
  IF v_amount > v_inv.fund_amount THEN
    RAISE EXCEPTION 'Withdrawal amount cannot exceed the investment principal.';
  END IF;

  PERFORM set_config('app.admin_withdrawal', 'on', true);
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

REVOKE ALL ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
