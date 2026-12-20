import {
  AGREEMENT_FEE_RUPEES, constantTimeEqual, createAdminClient, corsHeaders,
  feePaiseFromRupees, getRazorpayCredentials, hmacSha256Hex,
  isCapturedAgreementPayment, jsonResponse, razorpayAuthorization,
  refundCapturedRenewalFee, requireUser,
} from '../_shared/razorpay.ts';

type Body = { attempt_id:string; razorpay_order_id:string; razorpay_payment_id:string; razorpay_signature:string };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok',{headers:corsHeaders()});
  if (req.method !== 'POST') return jsonResponse({error:'Method not allowed.'},405);
  try {
    const user = await requireUser(req);
    const body = await req.json() as Body;
    if (!body.attempt_id || !body.razorpay_order_id || !body.razorpay_payment_id || !body.razorpay_signature) {
      return jsonResponse({error:'Payment verification details are incomplete.'},400);
    }
    const admin = createAdminClient();
    const {data: attempt,error} = await admin.from('agreement_renewal_payment_attempts')
      .select('id,user_id,status,failure_reason,fee_amount,razorpay_order_id,razorpay_payment_id,renewal_request_id')
      .eq('id',body.attempt_id).maybeSingle();
    if (error || !attempt || attempt.user_id !== user.id || attempt.razorpay_order_id !== body.razorpay_order_id) {
      return jsonResponse({error:'Payment order does not match this account.'},403);
    }
    if (attempt.status === 'paid' && attempt.renewal_request_id && attempt.razorpay_payment_id === body.razorpay_payment_id) {
      return jsonResponse({paid:true,renewal_request_id:attempt.renewal_request_id,duplicate_callback:true});
    }
    if (attempt.status === 'failed' && attempt.failure_reason === 'superseded_unpaid_order') {
      const refund = await refundCapturedRenewalFee(body.razorpay_payment_id, attempt.id, feePaiseFromRupees(attempt.fee_amount));
      return jsonResponse({ paid: false, superseded: true, refund_id: refund.id,
        message: 'This renewal checkout was replaced by a newer request. The captured fee has been refunded.' });
    }
    if (attempt.status === 'failed' && attempt.failure_reason === 'pending_renewal_conflict' && attempt.razorpay_payment_id === body.razorpay_payment_id) {
      const refund = await refundCapturedRenewalFee(body.razorpay_payment_id,attempt.id,feePaiseFromRupees(attempt.fee_amount));
      return jsonResponse({paid:false,duplicate_request:true,refund_id:refund.id,message:'A renewal request is already awaiting review. The duplicate fee was refunded.'});
    }
    const amount = feePaiseFromRupees(attempt.fee_amount);
    if (amount !== feePaiseFromRupees(AGREEMENT_FEE_RUPEES)) return jsonResponse({error:'Saved renewal fee is invalid.'},409);
    const credentials = await getRazorpayCredentials();
    const signature = await hmacSha256Hex(credentials.keySecret,`${body.razorpay_order_id}|${body.razorpay_payment_id}`);
    if (!constantTimeEqual(signature,body.razorpay_signature.toLowerCase())) return jsonResponse({error:'Payment signature verification failed.'},400);
    const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(body.razorpay_payment_id)}`,{headers:{authorization:await razorpayAuthorization()}});
    const payment = await response.json().catch(()=>null);
    if (!response.ok || payment?.order_id !== body.razorpay_order_id || payment?.amount !== amount || payment?.currency !== 'INR') {
      return jsonResponse({error:'Razorpay payment details do not match this renewal fee.'},400);
    }
    if (!isCapturedAgreementPayment(payment,body.razorpay_order_id,amount)) {
      return jsonResponse({paid:false,pending_capture:true,message:'Payment is being confirmed. Do not pay again.'},202);
    }
    const {data: requestId,error:completeError} = await admin.rpc('complete_agreement_renewal_payment',{p_attempt_id:attempt.id,p_payment_id:body.razorpay_payment_id});
    if (completeError?.message.includes('PENDING_RENEWAL_EXISTS')) {
      try {
        const refund = await refundCapturedRenewalFee(body.razorpay_payment_id,attempt.id,amount);
        await admin.from('agreement_renewal_payment_attempts').update({status:'failed',failure_reason:'pending_renewal_conflict',razorpay_payment_id:body.razorpay_payment_id,updated_at:new Date().toISOString()}).eq('id',attempt.id);
        return jsonResponse({paid:false,duplicate_request:true,refund_id:refund.id,message:'A renewal request is already awaiting review. No duplicate request was created; the second fee is refunded.'});
      } catch {
        return jsonResponse({paid:false,duplicate_request:true,refund_pending:true,message:'A renewal request already exists. No duplicate was created; the fee refund is being retried.'},202);
      }
    }
    if (completeError || !requestId) {
      console.error('Renewal completion pending:',completeError?.message);
      return jsonResponse({paid:false,message:'Payment is verified and the renewal request is being finalized. Do not pay again.'},202);
    }
    return jsonResponse({paid:true,renewal_request_id:requestId});
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Renewal payment could not be verified.';
    return jsonResponse({error:message},message.includes('Sign in') || message.includes('session') ? 401 : 400);
  }
});
