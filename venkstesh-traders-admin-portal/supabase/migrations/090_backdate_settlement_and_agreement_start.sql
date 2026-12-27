-- Finish date-aware settlement:
-- interest is never credited past today, a withdrawal request does not
-- change earnings until approval, and a new agreement starts on invested_date.

CREATE OR REPLACE FUNCTION public.process_investment_interest(
  p_investment_id UUID,
  p_as_of DATE DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inv RECORD;
  v_as_of DATE := LEAST(COALESCE(p_as_of, public.kolkata_today()), public.kolkata_today());
  v_days INTEGER;
  v_should INTEGER;
  v_delta INTEGER;
  v_monthly_interest NUMERIC(15, 2);
  v_monthly_tds NUMERIC(15, 2);
  v_monthly_net NUMERIC(15, 2);
BEGIN
  SELECT
    id,
    fund_amount,
    interest_rate,
    tds_percent,
    invested_date,
    pay_date,
    completed_interest_periods,
    total_earnings,
    tds_deducted_amount
  INTO inv
  FROM public.investments
  WHERE id = p_investment_id
    AND status = 'Active'
    AND invested_date IS NOT NULL
    AND pay_date IS NOT NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_as_of < inv.pay_date OR v_as_of < inv.invested_date THEN
    v_should := 0;
  ELSE
    v_days := v_as_of - inv.invested_date;
    IF v_days < 30 THEN
      v_should := 0;
    ELSE
      v_should := v_days / 30;
    END IF;
  END IF;

  v_delta := v_should - COALESCE(inv.completed_interest_periods, 0);
  IF v_delta = 0 THEN
    RETURN;
  END IF;

  v_monthly_interest := ROUND(inv.fund_amount * inv.interest_rate, 2);
  v_monthly_tds := ROUND(v_monthly_interest * inv.tds_percent, 2);
  v_monthly_net := v_monthly_interest - v_monthly_tds;

  UPDATE public.investments
  SET
    completed_interest_periods = v_should,
    tds_deducted_amount = GREATEST(0, inv.tds_deducted_amount + (v_monthly_tds * v_delta)),
    total_earnings = GREATEST(0, inv.total_earnings + (v_monthly_net * v_delta)),
    current_value = inv.fund_amount + GREATEST(0, inv.total_earnings + (v_monthly_net * v_delta)),
    updated_at = NOW()
  WHERE id = inv.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.close_investment_on_withdrawal_approved()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv RECORD;
  v_new_principal NUMERIC(15, 2);
  v_restart DATE;
  v_as_of DATE;
BEGIN
  IF NEW.status = 'Approved'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    v_restart := COALESCE(NEW.requested_on, public.kolkata_today());
    v_as_of := LEAST(v_restart, public.kolkata_today());

    PERFORM public.process_investment_interest(NEW.investment_id, v_as_of);

    IF NEW.strategy = 'partial' THEN
      SELECT id, fund_amount, total_earnings
      INTO v_inv
      FROM public.investments
      WHERE id = NEW.investment_id
        AND status = 'Active'
      FOR UPDATE;

      IF NOT FOUND THEN
        RETURN NEW;
      END IF;

      v_new_principal := v_inv.fund_amount - NEW.withdrawal_amount;
      IF v_new_principal <= 0 THEN
        RAISE EXCEPTION 'Partial withdrawal would leave no principal. Use full withdrawal instead.';
      END IF;

      UPDATE public.investments
      SET
        fund_amount = v_new_principal,
        invested_date = v_restart,
        completed_interest_periods = 0,
        current_value = v_new_principal + COALESCE(total_earnings, 0),
        updated_at = NOW()
      WHERE id = NEW.investment_id
        AND status = 'Active';

      PERFORM public.process_investment_interest(NEW.investment_id, public.kolkata_today());
    ELSE
      UPDATE public.investments
      SET status = 'Closed', updated_at = NOW()
      WHERE id = NEW.investment_id
        AND status = 'Active';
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
  p_withdrawal_amount NUMERIC,
  p_requested_on DATE DEFAULT NULL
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
  v_requested_on DATE := COALESCE(p_requested_on, public.kolkata_today());
BEGIN
  PERFORM public.admin_portal_session_username(p_token);
  IF p_strategy NOT IN ('full', 'partial') THEN
    RAISE EXCEPTION 'Choose full or partial withdrawal.';
  END IF;

  SELECT * INTO v_inv FROM public.investments
  WHERE id = p_investment_id AND user_id = p_user_id AND status = 'Active'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected active investment was not found.';
  END IF;

  IF v_inv.invested_date IS NOT NULL AND v_requested_on < v_inv.invested_date THEN
    RAISE EXCEPTION 'Withdrawal date cannot be before the investment date.';
  END IF;

  v_amount := CASE WHEN p_strategy = 'full' THEN v_inv.fund_amount ELSE p_withdrawal_amount END;
  IF v_amount > v_inv.fund_amount THEN
    RAISE EXCEPTION 'Withdrawal amount cannot exceed the investment principal.';
  END IF;

  PERFORM set_config('app.admin_withdrawal', 'on', true);
  INSERT INTO public.withdrawals(
    user_id, investment_id, bank_account_id, status, withdrawal_amount, strategy, net_payout, requested_on
  )
  VALUES (
    p_user_id, v_inv.id, v_inv.bank_account_id, 'Processing', v_amount, p_strategy, v_amount, v_requested_on
  )
  RETURNING * INTO v_row;

  RETURN json_build_object(
    'id', v_row.id,
    'request_id', v_row.request_id,
    'status', v_row.status,
    'withdrawal_amount', v_row.withdrawal_amount,
    'strategy', v_row.strategy,
    'requested_on', v_row.requested_on
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_investment_agreement(
  p_investment_id UUID,
  p_branch TEXT,
  p_cheque_no TEXT,
  p_cheque_bank_name TEXT,
  p_cheque_bank_address TEXT,
  p_renewal_id UUID DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_branch TEXT := lower(trim(COALESCE(p_branch, '')));
  v_cheque_no TEXT := trim(COALESCE(p_cheque_no, ''));
  v_bank_name TEXT := trim(COALESCE(p_cheque_bank_name, ''));
  v_bank_address TEXT := trim(COALESCE(p_cheque_bank_address, ''));
  v_today DATE := public.kolkata_today();
  v_amount NUMERIC(14, 2);
  v_invested_date DATE;
  v_renewal_start DATE;
  v_agreement_id UUID;
  v_start DATE;
BEGIN
  IF v_branch NOT IN ('ballari', 'raichur') THEN
    RAISE EXCEPTION 'Select the branch for this agreement.';
  END IF;

  IF v_cheque_no = '' THEN
    RAISE EXCEPTION 'Cheque number is required.';
  END IF;

  IF v_bank_name = '' THEN
    RAISE EXCEPTION 'Cheque bank name is required.';
  END IF;

  IF v_bank_address = '' THEN
    RAISE EXCEPTION 'Cheque bank address is required.';
  END IF;

  SELECT i.fund_amount, i.invested_date
  INTO v_amount, v_invested_date
  FROM public.investments i
  WHERE i.id = p_investment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Investment not found.';
  END IF;

  IF p_renewal_id IS NOT NULL THEN
    SELECT r.renewal_start_date
    INTO v_renewal_start
    FROM public.agreement_renewal_requests r
    WHERE r.id = p_renewal_id
      AND r.investment_id = p_investment_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Renewal request does not belong to this investment.';
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.agreement_cheque_presets (bank_name, bank_address)
    VALUES (v_bank_name, v_bank_address)
    ON CONFLICT (lower(bank_name), lower(bank_address)) DO UPDATE
      SET used_count = agreement_cheque_presets.used_count + 1,
          last_used_at = NOW();
  EXCEPTION
    WHEN undefined_table THEN NULL;
    WHEN OTHERS THEN NULL;
  END;

  BEGIN
    PERFORM public.admin_remember_cheque_field('cheque_no', v_cheque_no);
    PERFORM public.admin_remember_cheque_field('bank_name', v_bank_name);
    PERFORM public.admin_remember_cheque_field('bank_address', v_bank_address);
  EXCEPTION
    WHEN undefined_table THEN NULL;
    WHEN undefined_function THEN NULL;
    WHEN OTHERS THEN NULL;
  END;

  IF p_renewal_id IS NULL THEN
    SELECT id, agreement_date
    INTO v_agreement_id, v_start
    FROM public.investment_agreements
    WHERE investment_id = p_investment_id
      AND renewal_id IS NULL;
  ELSE
    SELECT id, agreement_date
    INTO v_agreement_id, v_start
    FROM public.investment_agreements
    WHERE renewal_id = p_renewal_id;
  END IF;

  IF v_agreement_id IS NULL THEN
    IF p_renewal_id IS NULL THEN
      v_start := COALESCE(v_invested_date, v_today);
    ELSE
      v_start := COALESCE(v_renewal_start, v_invested_date, v_today);
    END IF;
  ELSE
    v_start := COALESCE(v_start, v_today);
  END IF;

  IF v_agreement_id IS NULL THEN
    INSERT INTO public.investment_agreements (
      investment_id, renewal_id, branch, agreement_date, period_from, period_to,
      fund_amount, cheque_no, cheque_bank_name, cheque_bank_address
    ) VALUES (
      p_investment_id, p_renewal_id, v_branch, v_start, v_start,
      (v_start + INTERVAL '1 year' - INTERVAL '1 day')::DATE,
      v_amount, v_cheque_no, v_bank_name, v_bank_address
    )
    RETURNING id INTO v_agreement_id;
  ELSE
    UPDATE public.investment_agreements
    SET
      branch = v_branch,
      agreement_date = v_start,
      period_from = v_start,
      period_to = (v_start + INTERVAL '1 year' - INTERVAL '1 day')::DATE,
      fund_amount = v_amount,
      cheque_no = v_cheque_no,
      cheque_bank_name = v_bank_name,
      cheque_bank_address = v_bank_address,
      updated_at = NOW()
    WHERE id = v_agreement_id;
  END IF;

  RETURN public.admin_agreement_payload(v_agreement_id);
END;
$$;

REVOKE ALL ON FUNCTION public.process_investment_interest(UUID, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_save_investment_agreement(UUID, TEXT, TEXT, TEXT, TEXT, UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.process_investment_interest(UUID, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_investment_agreement(UUID, TEXT, TEXT, TEXT, TEXT, UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
