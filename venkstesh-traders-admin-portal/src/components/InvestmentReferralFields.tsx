import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import {
  listReferrerOptions,
  previewReferralEarnings,
  type ReferrerOption,
} from '../services/investmentRequestService';
import { ReferralEarningsPreview } from './ReferralEarningsPreview';

export type ReferralDraft = {
  search: string;
  referrer: ReferrerOption | null;
  ratePercent: string;
};

export const EMPTY_REFERRAL: ReferralDraft = { search: '', referrer: null, ratePercent: '' };

export function parseReferralPercent(value: string): number | null {
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(value.trim())) return null;
  const percent = Number(value);
  if (!(percent > 0 && percent <= 100)) return null;
  return Math.round(percent * 100) / 10000;
}

export function validateReferral(draft: ReferralDraft, customerUserId: string) {
  const errors: { referrer?: string; rate?: string } = {};
  if (!draft.referrer) {
    if (draft.search.trim()) errors.referrer = 'Select a referrer from the list, or clear this field.';
    return errors;
  }
  if (draft.referrer.user_id === customerUserId) {
    errors.referrer = 'A customer cannot refer their own investment.';
  }
  if (parseReferralPercent(draft.ratePercent) == null) {
    errors.rate = 'Enter a rate above 0 and up to 100, with at most 2 decimals.';
  }
  return errors;
}

type Props = {
  value: ReferralDraft;
  onChange: (update: (prev: ReferralDraft) => ReferralDraft) => void;
  customerUserId: string;
  amount: number;
  investedDate: string;
  errors: { referrer?: string; rate?: string };
  onClearError: (field: 'referrer' | 'rate') => void;
};

export function InvestmentReferralFields({ value, onChange, customerUserId, amount, investedDate, errors, onClearError }: Props) {
  const [options, setOptions] = useState<ReferrerOption[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [defaultPercent, setDefaultPercent] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const query = value.referrer ? '' : value.search;

  useEffect(() => {
    if (!menuOpen) return;
    let cancelled = false;
    setLoading(true);
    const handle = window.setTimeout(() => {
      listReferrerOptions(query, customerUserId)
        .then((rows) => {
          if (cancelled) return;
          setOptions(rows);
          setLoadError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setOptions([]);
          setLoadError(err instanceof Error ? err.message : 'Failed to load referrers');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [menuOpen, query, customerUserId]);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointer(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setMenuOpen(false);
    }
    window.addEventListener('mousedown', onPointer);
    return () => window.removeEventListener('mousedown', onPointer);
  }, [menuOpen]);

  useEffect(() => {
    let cancelled = false;
    previewReferralEarnings({ amount: 0, investedDate: '', rate: null })
      .then((data) => {
        if (cancelled) return;
        const percent = String(Math.round(data.default_referral_rate * 10000) / 100);
        setDefaultPercent(percent);
        onChange((prev) => (prev.referrer && !prev.ratePercent ? { ...prev, ratePercent: percent } : prev));
      })
      .catch(() => {
        // The admin can still type the rate; the preview reports load errors.
      });
    return () => {
      cancelled = true;
    };
  }, [onChange]);

  function clear() {
    onChange(() => EMPTY_REFERRAL);
    setMenuOpen(false);
    onClearError('referrer');
    onClearError('rate');
  }

  const referrer = value.referrer;

  return (
    <section className="create-section">
      <h3>Referral Details</h3>
      <div className="create-grid" style={{ alignItems: 'start' }}>
        <div className="create-field">
          <label htmlFor="investment-referrer">
            <span>Referred By (Optional)</span>
          </label>
          <div className="customer-combobox" ref={wrapRef}>
            <div className="customer-combobox-input">
              <Search size={16} />
              <input
                id="investment-referrer"
                value={value.search}
                autoComplete="off"
                placeholder="Name, ID, or referral code"
                onFocus={() => setMenuOpen(true)}
                onClick={() => setMenuOpen(true)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && menuOpen) event.preventDefault();
                }}
                onChange={(event) => {
                  const search = event.target.value;
                  onChange((prev) => ({ ...prev, search, referrer: null }));
                  setMenuOpen(true);
                  onClearError('referrer');
                }}
              />
              {value.search ? (
                <button type="button" className="referrer-clear-btn" onClick={clear} aria-label="Clear referrer">
                  <X size={16} />
                </button>
              ) : (
                <ChevronDown size={16} />
              )}
            </div>
            {menuOpen ? (
              <ul className="customer-combobox-menu">
                {loading ? (
                  <li className="customer-combobox-empty">Searching…</li>
                ) : loadError ? (
                  <li className="customer-combobox-empty">{loadError}</li>
                ) : options.length === 0 ? (
                  <li className="customer-combobox-empty">No referrers found</li>
                ) : (
                  options.map((row) => (
                    <li key={row.user_id}>
                      <button
                        type="button"
                        onClick={() => {
                          onChange((prev) => ({
                            search: row.full_name,
                            referrer: row,
                            ratePercent: prev.ratePercent || defaultPercent,
                          }));
                          setMenuOpen(false);
                          onClearError('referrer');
                        }}
                      >
                        <strong>{row.full_name}</strong>
                        <small>
                          {row.customer_id ?? '—'} · Code {row.referral_code ?? '—'} · {row.mobile_number}
                        </small>
                      </button>
                    </li>
                  ))
                )}
              </ul>
            ) : null}
          </div>
          {errors.referrer ? <em>{errors.referrer}</em> : null}
          <small>
            {referrer
              ? `${referrer.customer_id ?? '—'} · Referral code ${referrer.referral_code ?? 'will be generated'}`
              : 'Leave empty if nobody referred this investment.'}
          </small>
        </div>

        <label className="create-field">
          <span>Referral Rate (% per month)</span>
          <input
            inputMode="decimal"
            value={referrer ? value.ratePercent : ''}
            disabled={!referrer}
            placeholder={referrer ? 'e.g. 1.5' : 'Select a referrer first'}
            onChange={(event) => {
              const ratePercent = event.target.value.replace(/[^\d.]/g, '');
              onChange((prev) => ({ ...prev, ratePercent }));
              onClearError('rate');
            }}
          />
          {errors.rate ? <em>{errors.rate}</em> : null}
        </label>
      </div>

      {referrer ? (
        <ReferralEarningsPreview
          amount={amount}
          investedDate={investedDate}
          rate={parseReferralPercent(value.ratePercent)}
          referrerName={referrer.full_name}
        />
      ) : null}
    </section>
  );
}
