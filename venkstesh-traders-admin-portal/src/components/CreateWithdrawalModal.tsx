import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { listCustomerOptions, type CustomerOption } from '../services/investmentRequestService';
import { createAdminWithdrawal, listActiveInvestmentsForCustomer, type ActiveInvestmentOption } from '../services/adminWithdrawalCreateService';
import { formatDate, formatInr, kolkataTodayIso } from '../utils/format';

type Props = { open: boolean; onClose: () => void; onCreated: () => void };

export function CreateWithdrawalModal({ open, onClose, onCreated }: Props) {
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [search, setSearch] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [userId, setUserId] = useState('');
  const [investments, setInvestments] = useState<ActiveInvestmentOption[]>([]);
  const [investmentId, setInvestmentId] = useState('');
  const [strategy, setStrategy] = useState<'full' | 'partial'>('full');
  const [amount, setAmount] = useState('');
  const [requestedOn, setRequestedOn] = useState(kolkataTodayIso());
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingInvestments, setLoadingInvestments] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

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
    if (!open || !userId) {
      setInvestments([]);
      setLoadingInvestments(false);
      return;
    }
    let active = true;
    setInvestments([]);
    setInvestmentId('');
    setError('');
    setLoadingInvestments(true);
    void listActiveInvestmentsForCustomer(userId).then((rows) => {
      if (!active) return;
      setInvestments(rows);
      setAmount('');
    }).catch((e) => {
      if (active) setError(e instanceof Error ? e.message : 'Could not load active plans.');
    }).finally(() => { if (active) setLoadingInvestments(false); });
    return () => { active = false; };
  }, [open, userId]);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setMenuOpen(false);
    setUserId('');
    setInvestments([]);
    setInvestmentId('');
    setStrategy('full');
    setAmount('');
    setRequestedOn(kolkataTodayIso());
    setError('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    window.addEventListener('mousedown', onPointer);
    return () => window.removeEventListener('mousedown', onPointer);
  }, [open]);

  if (!open) return null;

  const selected = investments.find((row) => row.id === investmentId);
  const maxPartialAmount = selected
    ? Math.min(selected.fund_amount, selected.available_principal)
    : 0;
  function clampPartialAmount(raw: string, maxAmount: number): string {
    if (!raw) return '';
    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) return '';
    if (numeric > maxAmount) {
      return Number.isInteger(maxAmount) ? String(maxAmount) : maxAmount.toFixed(2);
    }
    return raw;
  }

  function selectCustomer(row: CustomerOption) {
    setUserId(row.user_id);
    setSearch(row.full_name);
    setMenuOpen(false);
    setError('');
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!userId || !selected) { setError('Select a customer and active investment.'); return; }
    const numericAmount = strategy === 'full' ? selected.fund_amount : Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) { setError('Enter a valid withdrawal amount.'); return; }
    if (numericAmount > selected.fund_amount) { setError('Withdrawal amount cannot exceed the investment principal.'); return; }
    if (strategy === 'partial' && numericAmount > maxPartialAmount) {
      setError(`Withdrawal amount cannot exceed the principal of ${formatInr(maxPartialAmount)}.`);
      return;
    }
    if (!requestedOn) {
      setError('Select the withdrawal date.');
      return;
    }
    if (selected.invested_date && requestedOn < selected.invested_date.slice(0, 10)) {
      setError('Withdrawal date cannot be before the investment date.');
      return;
    }
    setSubmitting(true);
    try {
      await createAdminWithdrawal({
        userId,
        investmentId,
        strategy,
        amount: numericAmount,
        requestedOn,
      });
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
            <h3>Customer and Plan</h3>
            <div className="create-grid">
              <label className="create-field">
                <span>Customer</span>
                <div className="customer-combobox" ref={wrapRef}>
                  <div className="customer-combobox-input">
                    <Search size={16} />
                    <input
                      value={search}
                      placeholder="Search customer by name or mobile"
                      onFocus={() => setMenuOpen(true)}
                      onChange={(event) => {
                        setSearch(event.target.value);
                        setMenuOpen(true);
                        setUserId('');
                        setInvestmentId('');
                      }}
                    />
                    <ChevronDown size={16} />
                  </div>
                  {menuOpen ? (
                    <ul className="customer-combobox-menu">
                      {loading ? <li className="customer-combobox-empty">Searching…</li> : null}
                      {!loading && customers.length === 0 ? <li className="customer-combobox-empty">No customers found</li> : null}
                      {customers.map((row) => (
                        <li key={row.user_id}>
                          <button type="button" onClick={() => selectCustomer(row)}>
                            <strong>{row.full_name}</strong>
                            <small>{row.customer_id ?? '—'} · {row.mobile_number}</small>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </label>
              <label className="create-field">
                <span>Active Investment</span>
                <select value={investmentId} disabled={!userId} onChange={(e) => {
                  setInvestmentId(e.target.value);
                  const row = investments.find((item) => item.id === e.target.value);
                  if (!row) {
                    setAmount('');
                    return;
                  }
                  setError('');
                  if (strategy === 'full') {
                    setAmount(row.fund_amount.toFixed(2));
                    return;
                  }
                  setAmount((current) => clampPartialAmount(current, Math.min(row.fund_amount, row.available_principal)));
                }}>
                  <option value="">{!userId ? 'Select a customer first' : loadingInvestments ? 'Loading active plans…' : investments.length ? 'Select active plan' : 'No active investments'}</option>
                  {investments.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.code} · {row.name} · {row.invested_date ? formatDate(row.invested_date) : '—'} · Principal {formatInr(row.fund_amount)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {selected ? (
              <div className="create-grid">
                <label className="create-field">
                  <span>Investment Date</span>
                  <input className="settings-input" value={selected.invested_date ? formatDate(selected.invested_date) : '—'} readOnly />
                </label>
                <label className="create-field">
                  <span>Principal</span>
                  <input className="settings-input" value={formatInr(selected.fund_amount)} readOnly />
                </label>
              </div>
            ) : null}
          </section>
          <section className="create-section">
            <h3>Withdrawal Details</h3>
            <div className="create-grid">
              <label className="create-field">
                <span>Withdrawal Type</span>
                <select value={strategy} onChange={(e) => {
                  const next = e.target.value as 'full' | 'partial';
                  setStrategy(next);
                  setAmount(next === 'full' && selected ? selected.fund_amount.toFixed(2) : '');
                }}>
                  <option value="full">Full withdrawal</option>
                  <option value="partial">Partial withdrawal</option>
                </select>
              </label>
              <label className="create-field">
                <span>Withdrawal Amount (₹)</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  max={strategy === 'partial' ? maxPartialAmount || undefined : selected?.fund_amount}
                  value={amount}
                  onChange={(e) => {
                    if (strategy !== 'partial' || !selected) {
                      setAmount(e.target.value);
                      return;
                    }
                    setAmount(clampPartialAmount(e.target.value, maxPartialAmount));
                  }}
                  placeholder={selected ? (strategy === 'full' ? selected.fund_amount.toFixed(2) : `Up to ${maxPartialAmount}`) : 'Select an active plan'}
                  disabled={!selected || strategy === 'full'}
                />
              </label>
            </div>
            <div className="create-grid">
              <label className="create-field">
                <span>Withdrawal Date</span>
                <input
                  type="date"
                  value={requestedOn}
                  min={selected?.invested_date ? selected.invested_date.slice(0, 10) : undefined}
                  onChange={(event) => setRequestedOn(event.target.value)}
                />
              </label>
            </div>
            <p className="muted">Interest and TDS are calculated through this date. A partial withdrawal restarts the interest clock from this date.</p>
            {selected ? <p className="muted">Payout bank: {selected.bank_name || 'Bank on the investment'} · {selected.account_number || 'account on file'}</p> : null}
          </section>
        </div>
        <footer className="create-customer-footer">
          <button type="button" className="ghost-btn" onClick={onClose} disabled={submitting}>Cancel</button>
          <button type="submit" className="gold-btn create-submit-btn" disabled={submitting}>{submitting ? 'Creating…' : 'Create Withdrawal Request'}</button>
        </footer>
      </form>
    </div>
  );
}
