import { useEffect, useState, type SubmitEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { AppHeader } from '../components/AppHeader';
import { ErrorBanner } from '../components/States';
import { usePortalSettings } from '../hooks/usePortalSettings';
import type { AdminOutletContext } from '../layouts/AdminLayout';
import type { PortalSettings } from '../types/admin';
import { PasswordInput } from '../components/PasswordInput';
import { readPortalSession } from '../services/authService';
import { saveGatewayCredentials } from '../services/settingsService';

type FormState = Omit<PortalSettings, 'updated_at' | 'api_key_masked' | 'gateway_configured' | 'webhook_secret'>;

const EMPTY: FormState = {
  platform_name: '',
  support_email: '',
  support_phone: '',
  support_address: '',
  default_currency: 'INR',
  min_investment_amount: 0,
  max_investment_amount: 0,
  gateway_provider: '',
  merchant_id: '',
  api_key: '',
  api_secret: '',
  max_single_transaction: 1000000,
  daily_transfer_limit: 5000000,
};

function formatAmountInput(value: number): string {
  if (!Number.isFinite(value) || value === 0) {
    return '';
  }
  return value.toLocaleString('en-IN', {
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  });
}

function parseAmountInput(value: string): number {
  const cleaned = value.replace(/[₹,\s]/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function SettingsPage() {
  const { onOpenMenu } = useOutletContext<AdminOutletContext>();
  const portal = usePortalSettings();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [amountText, setAmountText] = useState({
    min: '',
    max: '',
  });
  const [gatewayAuth, setGatewayAuth] = useState({ username: '', password: '', webhookSecret: '' });

  useEffect(() => {
    if (!portal.settings) {
      return;
    }
    setForm({
      platform_name: portal.settings.platform_name,
      support_email: portal.settings.support_email,
      support_phone: portal.settings.support_phone,
      support_address: portal.settings.support_address,
      default_currency: portal.settings.default_currency,
      min_investment_amount: portal.settings.min_investment_amount,
      max_investment_amount: portal.settings.max_investment_amount,
      gateway_provider: portal.settings.gateway_provider,
      merchant_id: portal.settings.merchant_id,
      api_key: portal.settings.api_key,
      api_secret: portal.settings.api_secret,
      max_single_transaction: portal.settings.max_single_transaction,
      daily_transfer_limit: portal.settings.daily_transfer_limit,
    });
    setAmountText({
      min: formatAmountInput(portal.settings.min_investment_amount),
      max: formatAmountInput(portal.settings.max_investment_amount),
    });
    setGatewayAuth((prev) => ({
      ...prev,
      webhookSecret: portal.settings?.webhook_secret ?? '',
    }));
  }, [portal.settings]);

  function updateField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function onSave(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const loaded = portal.settings;
      const credentialsChanged = Boolean(
        loaded &&
          (form.api_key.trim() !== loaded.api_key ||
            form.api_secret !== loaded.api_secret ||
            gatewayAuth.webhookSecret !== loaded.webhook_secret ||
            form.merchant_id.trim() !== loaded.merchant_id.trim())
      );
      if (!gatewayAuth.username.trim() || !gatewayAuth.password) {
        throw new Error('Enter your current admin username and password to save settings.');
      }
      if (
        credentialsChanged &&
        (!form.api_key.trim() || !form.api_secret.trim() || !gatewayAuth.webhookSecret)
      ) {
        throw new Error('To change Razorpay, enter the API key, API secret, webhook secret, current admin username and password.');
      }
      if (credentialsChanged) {
        await saveGatewayCredentials({
          username: gatewayAuth.username,
          password: gatewayAuth.password,
          keyId: form.api_key.trim(),
          keySecret: form.api_secret,
          webhookSecret: gatewayAuth.webhookSecret,
          merchantId: form.merchant_id,
        });
      }
      await portal.save({
        ...form,
        min_investment_amount: parseAmountInput(amountText.min),
        max_investment_amount: parseAmountInput(amountText.max),
        api_key_masked: portal.settings?.api_key_masked ?? '',
        gateway_configured: portal.settings?.gateway_configured ?? false,
        webhook_secret: gatewayAuth.webhookSecret,
        // Unused in product flows — keep existing DB values so save RPC stays valid.
        max_single_transaction:
          portal.settings?.max_single_transaction ?? form.max_single_transaction,
        daily_transfer_limit:
          portal.settings?.daily_transfer_limit ?? form.daily_transfer_limit,
      }, { username: gatewayAuth.username, password: gatewayAuth.password });
      setGatewayAuth((prev) => ({ ...prev, username: '', password: '' }));
    } catch (err) {
      if (!portal.error) portal.setNotice(err instanceof Error ? err.message : 'Could not save settings.');
    }
  }

  async function onReset() {
    try {
      if (!gatewayAuth.username.trim() || !gatewayAuth.password) {
        portal.setNotice('Enter your current admin username and password to reset settings.');
        return;
      }
      await portal.reset({ username: gatewayAuth.username, password: gatewayAuth.password });
      setGatewayAuth({ username: '', password: '', webhookSecret: '' });
    } catch {
      /* error banner already set */
    }
  }

  return (
    <>
      <AppHeader
        title="Settings"
        subtitle="Configure platform defaults, payment gateway, and operational settings."
        onOpenMenu={onOpenMenu}
      />

      {portal.error ? (
        <ErrorBanner message={portal.error} onRetry={() => void portal.reload()} />
      ) : null}
      {portal.notice ? <div className="notice-box">{portal.notice}</div> : null}

      <form className="card settings-card" onSubmit={(event) => void onSave(event)}>
        {portal.isLoading ? (
          <p className="state-box">Loading settings…</p>
        ) : (
          <>
            <label className="settings-field">
              <span>Platform Name</span>
              <input
                className="settings-input"
                value={form.platform_name}
                onChange={(event) => updateField('platform_name', event.target.value)}
                placeholder="Venkatesh Traders"
              />
            </label>

            <label className="settings-field">
              <span>Support Email</span>
              <input
                className="settings-input"
                type="email"
                value={form.support_email}
                onChange={(event) => updateField('support_email', event.target.value)}
                placeholder="support@rouru.finance"
              />
            </label>

            <label className="settings-field">
              <span>Support Phone</span>
              <input
                className="settings-input"
                type="tel"
                value={form.support_phone}
                onChange={(event) => updateField('support_phone', event.target.value)}
                placeholder="+91 98765 43210"
              />
            </label>

            <label className="settings-field">
              <span>Support Address</span>
              <textarea
                className="settings-input"
                rows={3}
                value={form.support_address}
                onChange={(event) => updateField('support_address', event.target.value)}
                placeholder="Registered office address shown in the mobile app"
              />
            </label>

            <label className="settings-field">
              <span>Default Currency</span>
              <select
                className="settings-input"
                value={form.default_currency}
                onChange={(event) => updateField('default_currency', event.target.value)}
              >
                <option value="INR">INR</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            </label>

            <div className="settings-row">
              <label className="settings-field">
                <span>Minimum Investment Amount</span>
                <input
                  className="settings-input"
                  value={amountText.min ? `₹${amountText.min}` : ''}
                  onChange={(event) =>
                    setAmountText((prev) => ({
                      ...prev,
                      min: formatAmountInput(parseAmountInput(event.target.value)),
                    }))
                  }
                  placeholder="₹10,000"
                />
              </label>
              <label className="settings-field">
                <span>Maximum Investment Amount</span>
                <input
                  className="settings-input"
                  value={amountText.max ? `₹${amountText.max}` : ''}
                  onChange={(event) =>
                    setAmountText((prev) => ({
                      ...prev,
                      max: formatAmountInput(parseAmountInput(event.target.value)),
                    }))
                  }
                  placeholder="₹1,00,00,000"
                />
              </label>
            </div>

            <h3>Primary Gateway</h3>

            <label className="settings-field">
              <span>Gateway Provider</span>
              <input
                className="settings-input"
                value="Razorpay"
                readOnly
              />
            </label>

            <label className="settings-field">
              <span>Merchant ID</span>
              <input
                className="settings-input"
                value={form.merchant_id}
                onChange={(event) => updateField('merchant_id', event.target.value)}
              />
            </label>

            <label className="settings-field">
              <span>Razorpay API Key</span>
              <input
                className="settings-input"
                autoComplete="off"
                value={form.api_key}
                onChange={(event) => updateField('api_key', event.target.value)}
                placeholder={portal.settings?.gateway_configured ? '' : 'No key saved yet'}
              />
            </label>

            <label className="settings-field">
              <span>API Secret</span>
              <PasswordInput
                className="settings-input"
                autoComplete="off"
                defaultVisible
                value={form.api_secret}
                onChange={(event) => updateField('api_secret', event.target.value)}
                placeholder={portal.settings?.gateway_configured ? '' : 'No secret saved yet'}
              />
            </label>

            <label className="settings-field">
              <span>Webhook Signing Secret</span>
              <PasswordInput
                className="settings-input"
                autoComplete="off"
                defaultVisible
                value={gatewayAuth.webhookSecret}
                onChange={(event) => setGatewayAuth((prev) => ({ ...prev, webhookSecret: event.target.value }))}
                placeholder={portal.settings?.webhook_secret ? '' : 'No webhook secret saved yet'}
              />
            </label>
            <label className="settings-field">
              <span>Current Admin Username (required to save settings)</span>
              <input
                className="settings-input"
                autoComplete="username"
                value={gatewayAuth.username}
                onChange={(event) => setGatewayAuth((prev) => ({ ...prev, username: event.target.value }))}
                placeholder="Current admin username"
              />
            </label>
            <label className="settings-field">
              <span>Current Admin Password (required to save settings)</span>
              <PasswordInput
                className="settings-input"
                autoComplete="current-password"
                value={gatewayAuth.password}
                onChange={(event) => setGatewayAuth((prev) => ({ ...prev, password: event.target.value }))}
                placeholder="Current admin password"
              />
            </label>
            <p className="muted">The key, secret, and webhook secret shown here are the ones currently used for payments. Saving other settings leaves these unchanged. Only live Razorpay keys are accepted, and an account change is blocked while an investment payment is still open.</p>
            {!readPortalSession()?.token ? <p className="muted">Sign out and sign in again to load the saved Razorpay key and secret.</p> : null}
            {readPortalSession()?.token && !portal.settings?.gateway_configured ? <p className="muted">No key is saved in Settings yet. Payments still use the Supabase function secrets, which are not shown here.</p> : null}

            <div className="settings-actions">
              <button type="submit" className="primary-btn settings-save" disabled={portal.isSaving}>
                {portal.isSaving ? 'Saving…' : 'Save Changes'}
              </button>
              <button
                type="button"
                className="settings-reset"
                disabled={portal.isSaving}
                onClick={() => void onReset()}
              >
                Reset to Defaults
              </button>
            </div>
          </>
        )}
      </form>
    </>
  );
}
