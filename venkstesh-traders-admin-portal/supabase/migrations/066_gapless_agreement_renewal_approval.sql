-- Renewal start is fixed when the fee is paid: one day after the existing
-- agreement's 365-day end date. Approval may happen later without a gap.
ALTER TABLE public.agreement_renewal_requests
  ADD COLUMN IF NOT EXISTS renewal_start_date DATE;

CREATE OR REPLACE FUNCTION public.admin_decide_agreement_renewal(p_id UUID, p_action TEXT)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action TEXT := lower(trim(COALESCE(p_action, '')));
  v_req public.agreement_renewal_requests%ROWTYPE;
  v_inv public.investments%ROWTYPE;
  v_new_principal NUMERIC(14,2);
  v_renewal_start DATE;
BEGIN
  IF v_action NOT IN ('approve','reject') THEN RAISE EXCEPTION 'Action must be approve or reject.'; END IF;
  SELECT * INTO v_req FROM public.agreement_renewal_requests WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Renewal request not found.'; END IF;
  IF v_req.status <> 'Pending' THEN RAISE EXCEPTION 'Only Pending renewal requests can be decided.'; END IF;
  IF v_action = 'reject' THEN
    UPDATE public.agreement_renewal_requests SET status='Rejected',updated_at=NOW() WHERE id=p_id RETURNING * INTO v_req;
    RETURN json_build_object('id',v_req.id,'status',v_req.status,'mode',v_req.mode,'fund_amount',v_req.current_amount,'agreement_id',v_req.agreement_id,'action','reject');
  END IF;

  SELECT * INTO v_inv FROM public.investments WHERE id=v_req.investment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Linked investment not found.'; END IF;
  IF v_inv.status <> 'Active' THEN RAISE EXCEPTION 'Linked investment must be Active to renew.'; END IF;
  PERFORM public.process_investment_interest(v_inv.id);
  SELECT * INTO v_inv FROM public.investments WHERE id=v_req.investment_id FOR UPDATE;

  IF v_req.mode='increase' THEN
    IF COALESCE(v_req.increment_amount,0)<=0 THEN RAISE EXCEPTION 'Increase renewal requires a positive increment amount.'; END IF;
    v_new_principal := ROUND(COALESCE(v_inv.fund_amount,0)+v_req.increment_amount,2);
  ELSE
    v_new_principal := COALESCE(v_inv.fund_amount,v_req.current_amount);
  END IF;
  v_renewal_start := COALESCE(v_req.renewal_start_date,v_inv.invested_date + 366,(v_inv.created_at AT TIME ZONE 'Asia/Kolkata')::DATE + 366);

  UPDATE public.investments SET
    fund_amount=v_new_principal,
    invested_date=v_renewal_start,
    completed_interest_periods=0,
    current_value=v_new_principal+COALESCE(total_earnings,0),
    updated_at=NOW()
  WHERE id=v_inv.id AND status='Active';
  UPDATE public.agreement_renewal_requests SET status='Approved',updated_at=NOW() WHERE id=p_id RETURNING * INTO v_req;
  RETURN json_build_object('id',v_req.id,'status',v_req.status,'mode',v_req.mode,'fund_amount',v_new_principal,
    'increment_amount',v_req.increment_amount,'agreement_id',v_req.agreement_id,'invested_date',v_renewal_start,'action','approve');
END;
$$;

REVOKE ALL ON FUNCTION public.admin_decide_agreement_renewal(UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_decide_agreement_renewal(UUID,TEXT) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
