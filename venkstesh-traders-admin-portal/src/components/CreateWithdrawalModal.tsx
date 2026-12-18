import { useEffect, useState, type SubmitEvent } from 'react';
import { X } from 'lucide-react';
import { listCustomerOptions, type CustomerOption } from '../services/investmentRequestService';
import { createAdminWithdrawal, listActiveInvestmentsForCustomer, type ActiveInvestmentOption } from '../services/adminWithdrawalCreateService';
import { formatInr } from '../utils/format';

type Props = { open: boolean; onClose: () => void; onCreated: () => void };

export function CreateWithdrawalModal({ open, onClose, onCreated }: Props) {
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [search, setSearch] = useState('');
  const [userId, setUserId] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [investments, setInvestments] = useState<ActiveInvestmentOption[]>([]);
  const [investmentId, setInvestmentId] = useState('');
  const [strategy, setStrategy] = useState<'full' | 'partial'>('full');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingInvestments, setLoadingInvestments] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void listCustomerOptions(search).then((rows) => {
        if (active) setCustomers(rows);
      }).catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Could not load customers.');
      }).finally(() => { if (active) setLoading(false); });
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, search]);

  useEffect(() => {
    if (!open || !userId || !adminUsername || !adminPassword) {
      setInvestments([]);
      setLoadingInvestments(false);
      return;
    }
    let active = true;
    setInvestments([]);
    setInvestmentId('');
    setError('');
    setLoadingInvestments(true);
    void listActiveInvestmentsForCustomer(userId, adminUsername, adminPassword).then((rows) => {
      if (!active) return;
      setInvestments(rows);
      setAmount('');
    }).catch((e) => {
      if (active) setError(e instanceof Error ? e.message : 'Could not load active plans.');
    }).finally(() => { if (active) setLoadingInvestments(false); });
    return () => { active = false; };
  }, [open, userId, adminUsername, adminPassword]);

  useEffect(() => {
    if (open) {
      setSearch('');
      setUserId('');
      setAdminUsername('');
      setAdminPassword('');
      setInvestments([]);
      setInvestmentId('');
      setStrategy('full');
      setAmount('');
      setError('');
    }
  }, [open]);

  if (!open) return null;

  const selected = investments.find((row) => row.id === investmentId);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!adminUsername || !adminPassword) { setError('Enter your current admin username and password.'); return; }
    if (!userId || !selected) { setError('Select a customer and active investment.'); return; }
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) { setError('Enter a valid withdrawal amount.'); return; }
    setSubmitting(true);
    try {
      await createAdminWithdrawal({ username: adminUsername, password: adminPassword, userId, investmentId, strategy, amount: numericAmount });
      onCreated();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create withdrawal request.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={submitting ? undefined : onClose}>
      <form className="create-customer-modal add-investment-modal" role="dialog" aria-modal="true" aria-labelledby="create-withdrawal-title" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
        <header className="create-customer-head">
          <h2 id="create-withdrawal-title">Create Withdrawal Request</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close" disabled={submitting}><X size={18} /></button>
        </header>
        <div className="create-customer-body">
          {error ? <div className="error-box">{error}</div> : null}
          <section className="create-section">
            <h3>Admin Verification</h3>
            <div className="create-grid">
              <label className="create-field"><span>Admin Username</span><input value={adminUsername} onChange={(e) => setAdminUsername(e.target.value)} autoComplete="username" placeholder="Your admin username" /></label>
              <label className="create-field"><span>Current Admin Password</span><input type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} autoComplete="current-password" placeholder="Your current admin password" /></label>
            </div>
          </section>
          <section className="create-section">
            <h3>Customer and Plan</h3>
            <div className="create-grid">
              <label className="create-field">
                <span>Customer</span>
                <input value={search} onChange={(e) => { setSearch(e.target.value); setUserId(''); }} placeholder="Search customer by name or mobile" />
                <select value={userId} onChange={(e) => { setUserId(e.target.value); setError(''); }}>
                  <option value="">{loading ? 'Searching…' : 'Select customer'}</option>
                  {customers.map((c) => <option key={c.user_id} value={c.user_id}>{c.full_name} · {c.customer_id ?? c.mobile_number}</option>)}
                </select>
              </label>
              <label className="create-field">
                <span>Active Investment</span>
                <select value={investmentId} disabled={!userId} onChange={(e) => {
                  setInvestmentId(e.target.value);
                  const row = investments.find((item) => item.id === e.target.value);
                  if (row && strategy === 'full') setAmount(row.current_value.toFixed(2));
                }}>
                  <option value="">{!userId ? 'Select a customer first' : !adminPassword ? 'Enter admin credentials first' : loadingInvestments ? 'Loading active plans…' : investments.length ? 'Select active plan' : 'No active investments'}</option>
                  {investments.map((row) => <option key={row.id} value={row.id}>{row.code} · {row.name} · Principal {formatInr(row.fund_amount)}</option>)}
                </select>
              </label>
            </div>
          </section>
          <section className="create-section">
            <h3>Withdrawal Details</h3>
            <div className="create-grid">
              <label className="create-field">
                <span>Withdrawal Type</span>
                <select value={strategy} onChange={(e) => {
                  const next = e.target.value as 'full' | 'partial';
                  setStrategy(next);
                  setAmount(next === 'full' && selected ? selected.current_value.toFixed(2) : '');
                }}>
                  <option value="full">Full withdrawal</option>
                  <option value="partial">Partial withdrawal</option>
                </select>
              </label>
              <label className="create-field">
                <span>Amount (₹)</span>
                <input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={selected ? (strategy === 'full' ? selected.current_value.toFixed(2) : 'Enter partial amount') : 'Select an active plan'} disabled={!selected || strategy === 'full'} />
                {selected ? <small>Principal {formatInr(selected.fund_amount)} · Current value {formatInr(selected.current_value)}</small> : null}
              </label>
            </div>
            {selected ? <p className="muted">Payout bank: {selected.bank_name || 'Bank on the investment'} · {selected.account_number || 'account on file'}</p> : null}
          </section>
        </div>
        <footer className="create-customer-footer">
          <button type="button" className="ghost-btn" onClick={onClose} disabled={submitting}>Cancel</button>
          <button type="submit" className="gold-btn create-submit-btn" disabled={submitting}>{submitting ? 'Creating…' : 'Create Request'}</button>
        </footer>
      </form>
    </div>
  );
}
