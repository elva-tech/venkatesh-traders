# Razorpay agreement fee setup

The Add Investment flow charges a fixed ₹1,000 agreement fee as a separate Razorpay payment. The investment principal remains the amount entered by the customer. The investment request is inserted only after a captured payment is verified. Historical ₹1 test attempts remain supported so their callbacks are checked against the fee stored on each attempt.

## Credentials and environments

- `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are Supabase Edge Function secrets. The app never receives or stores the secret. The Key ID is returned to the native checkout at runtime.
- Use Razorpay **Test Mode** API keys for development and QA. Configure the **Live Mode** keys only for the production Supabase project after test transactions and the live checklist are complete.
- `RAZORPAY_WEBHOOK_SECRET` is the signing secret chosen when configuring the webhook in Razorpay. It is separate from the API Key Secret.
- Do not put any Razorpay secret in `EXPO_PUBLIC_*`, app config, source control, or a client build environment.

Set function secrets in Supabase Dashboard → Edge Functions → Secrets, or use the CLI:

```powershell
supabase secrets set RAZORPAY_KEY_ID=rzp_test_... RAZORPAY_KEY_SECRET=... RAZORPAY_WEBHOOK_SECRET=...
```

For local function development, copy `supabase/functions/razorpay.env.example` to `supabase/functions/.env` and fill it with Test Mode values. `.env` is git-ignored.

Use test values for a non-production Supabase project and live values for production. Do not paste the secret values into source code or chat.

## Database and Edge Functions

For a project that previously used the temporary fee, apply `supabase/migrations/029_restore_agreement_fee_1000.sql` to restore the database default to ₹1,000. Keep migration 028's allowed historical values so old ₹1 attempts can still be reconciled. Deploy the updated functions after the migration:

```powershell
npx --yes supabase@3.0.0 functions deploy create-investment-payment-order --use-api
npx --yes supabase@3.0.0 functions deploy verify-investment-payment --use-api
npx --yes supabase@3.0.0 functions deploy razorpay-investment-webhook --use-api
```

Configure a Razorpay webhook URL:

```text
https://<supabase-project-ref>.supabase.co/functions/v1/razorpay-investment-webhook
```

Subscribe to **payment.captured**. Copy the webhook signing secret into the `RAZORPAY_WEBHOOK_SECRET` Edge Function secret. Keep webhook signature verification enabled. The webhook is public by design and authenticates Razorpay using that signature.

## App build

The checkout uses Razorpay's native React Native SDK, which is not available in Expo Go. Generate a new native build (EAS development/preview/production or local prebuild) after installing this dependency. Existing Expo Go sessions cannot open the native checkout.

## Payment and duplicate handling

- The server creates a fixed ₹1,000 INR Razorpay order for new attempts; the client cannot set the fee amount. Existing attempts use their stored fee.
- The investment amount is validated separately against the current portal limits.
- Razorpay order IDs are saved before checkout opens. The database enforces unique user/request keys, unique gateway order and payment IDs, and a single unresolved order per user and investment title.
- Signature and captured payment details are checked server-side. A database function inserts the investment and marks the payment attempt paid in one transaction. Repeated verification/webhook delivery returns the same investment.
- If an app loses connectivity after payment, the webhook can complete the request. The app tells customers not to retry while confirmation is pending.

## Testing checklist

1. Apply migration and deploy functions to a non-production Supabase project.
2. Set Razorpay Test Mode keys and test webhook secret there.
3. Confirm Razorpay auto-capture is enabled (the flow only submits an investment after capture), then build and install a native development or preview app; do not use Expo Go.
4. Test UPI success, cancellation, failed payment, repeated submit, repeated verify callback, and webhook retry.
5. Verify the gateway payment amount is ₹1,000 while the database `fund_amount` remains the entered principal, and `agreement_charges` is ₹1,000.
6. Run a live payment only after the merchant account and UPI payment method are enabled, test results pass, and the client approves a real transaction.
