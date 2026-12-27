-- Admin can record an investment or withdrawal on a chosen business date.
-- Interest, TDS, referral periods, payout cycle, and the withdrawal ledger
-- follow that date. A withdrawal credits interest only through its own date.

CREATE OR REPLACE FUNCTION public.kolkata_today()
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
$$;

DROP FUNCTION IF EXISTS public.process_investment_interest(UUID);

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

CREATE OR REPLACE FUNCTION public.process_user_investment_interest()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  inv RECORD;
  v_updated_count INTEGER := 0;
  v_before INTEGER;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  FOR inv IN
    SELECT id, completed_interest_periods
    FROM public.investments
    WHERE user_id = v_user_id
      AND status = 'Active'
      AND invested_date IS NOT NULL
      AND pay_date IS NOT NULL
    FOR UPDATE
  LOOP
    v_before := COALESCE(inv.completed_interest_periods, 0);
    PERFORM public.process_investment_interest(inv.id, public.kolkata_today());
    IF EXISTS (
      SELECT 1
      FROM public.investments
      WHERE id = inv.id
        AND completed_interest_periods IS DISTINCT FROM v_before
    ) THEN
      v_updated_count := v_updated_count + 1;
    END IF;
  END LOOP;

  RETURN v_updated_count;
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
  v_as_of DATE;
BEGIN
  IF NEW.status = 'Approved'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    v_as_of := LEAST(COALESCE(NEW.requested_on, public.kolkata_today()), public.kolkata_today());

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
        invested_date = v_as_of,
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

CREATE OR REPLACE FUNCTION public.create_withdrawal_transaction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  plan_code TEXT;
BEGIN
  IF NEW.status = 'Paid'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    SELECT code INTO plan_code
    FROM public.investments
    WHERE id = NEW.investment_id;

    INSERT INTO public.transactions (
      user_id, transaction_type, amount, investment_id, investment_plan_id,
      reference_id, transaction_date, source_type, source_id
    )
    VALUES (
      NEW.user_id,
      'withdrawal',
      COALESCE(NEW.net_payout, NEW.withdrawal_amount),
      NEW.investment_id,
      COALESCE(plan_code, '—'),
      NULL,
      COALESCE(NEW.requested_on, (NEW.status_date AT TIME ZONE 'UTC')::DATE, public.kolkata_today()),
      'withdrawal',
      NEW.id
    )
    ON CONFLICT (source_type, source_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP FUNCTION IF EXISTS public.admin_create_investment_request(UUID, NUMERIC, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.admin_create_investment_request(
  p_user_id UUID,
  p_amount NUMERIC,
  p_bank_account_id UUID,
  p_fund_title TEXT DEFAULT NULL,
  p_invested_date DATE DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer_id TEXT;
  v_amount NUMERIC(15, 2) := COALESCE(p_amount, 0);
  v_min NUMERIC(15, 2);
  v_max NUMERIC(15, 2);
  v_bank_id UUID;
  v_nominee_id UUID;
  v_investment_id UUID;
  v_title TEXT := trim(COALESCE(p_fund_title, ''));
  v_next_n INTEGER;
  v_anchor DATE := COALESCE(p_invested_date, public.kolkata_today());
  v_cycle INTEGER := public.investment_cycle_day(v_anchor);
  v_pay_date DATE;
BEGIN
  v_pay_date := public.admin_pay_date_for_cycle(v_anchor, v_cycle);

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Select a customer.';
  END IF;
  IF p_bank_account_id IS NULL THEN
    RAISE EXCEPTION 'Select a bank account number.';
  END IF;

  SELECT c.customer_id INTO v_customer_id
  FROM public.customers c
  WHERE c.user_id = p_user_id;
  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'Customer not found.';
  END IF;

  SELECT ba.id INTO v_bank_id
  FROM public.bank_accounts ba
  WHERE ba.id = p_bank_account_id AND ba.user_id = p_user_id;
  IF v_bank_id IS NULL THEN
    RAISE EXCEPTION 'Selected bank account does not belong to this customer.';
  END IF;

  SELECT min_investment_amount, max_investment_amount
  INTO v_min, v_max
  FROM public.admin_portal_settings
  WHERE id = 1;
  v_min := COALESCE(v_min, 10000);
  v_max := COALESCE(v_max, 10000000);

  IF v_amount < v_min OR v_amount > v_max THEN
    RAISE EXCEPTION 'Investment amount must be between ₹% and ₹%.',
      to_char(v_min, 'FM999,999,999,990'),
      to_char(v_max, 'FM999,999,999,990');
  END IF;

  IF v_title = '' THEN
    SELECT COUNT(*)::INTEGER + 1 INTO v_next_n
    FROM public.investments i
    WHERE i.user_id = p_user_id;
    v_title := 'Investment ' || v_next_n::TEXT;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.investments i
    WHERE i.user_id = p_user_id
      AND lower(trim(i.name)) = lower(v_title)
  ) THEN
    RAISE EXCEPTION 'An investment with this title already exists for this customer.';
  END IF;

  SELECT n.id INTO v_nominee_id
  FROM public.nominees n
  WHERE n.user_id = p_user_id
  ORDER BY n.created_at ASC
  LIMIT 1;
  IF v_nominee_id IS NULL THEN
    RAISE EXCEPTION 'Customer has no nominee. Add a nominee before creating an investment.';
  END IF;

  INSERT INTO public.investments (
    user_id, name, detail_subtitle, fund_amount, interest_rate, tds_percent,
    status, bank_account_id, nominee_id, pay_date, agreement_charges,
    current_value, total_earnings, tds_deducted_amount, completed_interest_periods,
    payout_day, invested_date
  ) VALUES (
    p_user_id, v_title, v_title, v_amount, 0.05, 0.10,
    'Pending', v_bank_id, v_nominee_id, v_pay_date, 1000,
    v_amount, 0, 0, 0,
    v_cycle, p_invested_date
  )
  RETURNING id INTO v_investment_id;

  RETURN json_build_object(
    'ok', true,
    'id', v_investment_id,
    'user_id', p_user_id,
    'customer_id', v_customer_id,
    'bank_account_id', v_bank_id,
    'fund_amount', v_amount,
    'name', v_title,
    'detail_subtitle', v_title,
    'status', 'Pending',
    'invested_date', p_invested_date
  );
END;
$$;

DROP FUNCTION IF EXISTS public.admin_decide_investment(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.admin_decide_investment(
  p_id UUID,
  p_action TEXT,
  p_invested_date DATE DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action TEXT := lower(trim(COALESCE(p_action, '')));
  v_row public.investments%ROWTYPE;
  v_today DATE := public.kolkata_today();
BEGIN
  SELECT * INTO v_row
  FROM public.investments
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Investment request not found';
  END IF;
  IF v_row.status NOT IN ('Pending', 'Under Review') THEN
    RAISE EXCEPTION 'This request has already been decided.';
  END IF;

  IF v_action = 'approve' THEN
    UPDATE public.investments
    SET
      status = 'Active',
      invested_date = COALESCE(p_invested_date, invested_date, v_today),
      current_value = fund_amount + COALESCE(total_earnings, 0),
      updated_at = NOW()
    WHERE id = p_id
    RETURNING * INTO v_row;

    PERFORM public.process_investment_interest(v_row.id, v_today);
    SELECT * INTO v_row FROM public.investments WHERE id = p_id;
  ELSIF v_action = 'hold' THEN
    UPDATE public.investments
    SET status = 'Under Review', updated_at = NOW()
    WHERE id = p_id
    RETURNING * INTO v_row;
  ELSIF v_action = 'reject' THEN
    UPDATE public.investments
    SET status = 'Rejected', updated_at = NOW()
    WHERE id = p_id
    RETURNING * INTO v_row;
  ELSE
    RAISE EXCEPTION 'Action must be approve, hold, or reject.';
  END IF;

  RETURN json_build_object(
    'id', v_row.id,
    'request_id', v_row.request_id,
    'status', v_row.status,
    'fund_amount', v_row.fund_amount,
    'invested_date', v_row.invested_date,
    'action', v_action
  );
END;
$$;

DROP FUNCTION IF EXISTS public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC);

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

DROP FUNCTION IF EXISTS public.admin_decide_withdrawal(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.admin_decide_withdrawal(
  p_id UUID,
  p_action TEXT,
  p_requested_on DATE DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action TEXT := lower(trim(COALESCE(p_action, '')));
  v_row public.withdrawals%ROWTYPE;
  v_inv public.investments%ROWTYPE;
  v_settlement JSON;
  v_net NUMERIC(15, 2);
  v_requested_on DATE;
BEGIN
  SELECT * INTO v_row
  FROM public.withdrawals
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Withdrawal request not found';
  END IF;
  IF v_row.status NOT IN ('Processing', 'On Hold') THEN
    RAISE EXCEPTION 'This withdrawal has already been decided.';
  END IF;

  SELECT * INTO v_inv
  FROM public.investments
  WHERE id = v_row.investment_id;

  v_requested_on := COALESCE(p_requested_on, v_row.requested_on, public.kolkata_today());
  IF v_inv.invested_date IS NOT NULL AND v_requested_on < v_inv.invested_date THEN
    RAISE EXCEPTION 'Withdrawal date cannot be before the investment date.';
  END IF;

  IF v_action = 'approve' THEN
    UPDATE public.withdrawals
    SET requested_on = v_requested_on, updated_at = NOW()
    WHERE id = p_id;

    v_settlement := public.admin_withdrawal_settlement(
      v_row.strategy,
      v_row.withdrawal_amount,
      v_inv.total_earnings,
      v_inv.tds_percent,
      NULL
    );
    v_net := (v_settlement->>'net_payout')::NUMERIC;

    UPDATE public.withdrawals
    SET
      net_payout = v_net,
      status = 'Approved',
      status_date = NOW(),
      updated_at = NOW()
    WHERE id = p_id
    RETURNING * INTO v_row;

    UPDATE public.withdrawals
    SET
      status = 'Paid',
      status_date = NOW(),
      updated_at = NOW()
    WHERE id = p_id
    RETURNING * INTO v_row;
  ELSIF v_action = 'hold' THEN
    UPDATE public.withdrawals
    SET status = 'On Hold', status_date = NOW(), updated_at = NOW()
    WHERE id = p_id
    RETURNING * INTO v_row;
  ELSIF v_action = 'reject' THEN
    UPDATE public.withdrawals
    SET status = 'Rejected', status_date = NOW(), updated_at = NOW()
    WHERE id = p_id
    RETURNING * INTO v_row;
  ELSE
    RAISE EXCEPTION 'Action must be approve, hold, or reject.';
  END IF;

  RETURN json_build_object(
    'id', v_row.id,
    'status', v_row.status,
    'net_payout', v_row.net_payout,
    'withdrawal_amount', v_row.withdrawal_amount,
    'requested_on', v_row.requested_on,
    'action', v_action
  );
END;
$$;

REVOKE ALL ON FUNCTION public.kolkata_today() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_investment_interest(UUID, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_create_investment_request(UUID, NUMERIC, UUID, TEXT, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_decide_investment(UUID, TEXT, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_decide_withdrawal(UUID, TEXT, DATE) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.admin_create_investment_request(UUID, NUMERIC, UUID, TEXT, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_decide_investment(UUID, TEXT, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_withdrawal(TEXT, UUID, UUID, TEXT, NUMERIC, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_decide_withdrawal(UUID, TEXT, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_investment_interest(UUID, DATE) TO authenticated;

NOTIFY pgrst, 'reload schema';
