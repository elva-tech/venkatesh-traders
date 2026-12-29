import { useEffect, useState } from 'react';
import {
  previewReferralEarnings,
  type ReferralEarningsPreview as Preview,
} from '../services/investmentRequestService';
import { formatDate, formatInr, formatTdsRate } from '../utils/format';

type Props = {
  amount: number;
  investedDate: string;
  rate: number | null;
  payoutDay?: number | null;
  referrerName: string;
};

function money(value: number): string {
  return formatInr(value, Number.isInteger(value) ? 0 : 2);
}

export function ReferralEarningsPreview({ amount, investedDate, rate, payoutDay = null, referrerName }: Props) {
  const [result, setResult] = useState<{ key: string; data: Preview | null; error: string | null } | null>(null);
  const valid = amount > 0 && Number.isFinite(amount) && /^\d{4}-\d{2}-\d{2}$/.test(investedDate) && rate != null && rate > 0;
  const key = `${amount}|${investedDate}|${rate}|${payoutDay}`;

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    const handle = window.setTimeout(() => {
      previewReferralEarnings({ amount, investedDate, rate, payoutDay })
        .then((data) => {
          if (!cancelled) setResult({ key, data, error: null });
        })
        .catch((err) => {
          if (!cancelled) {
            setResult({ key, data: null, error: err instanceof Error ? err.message : 'Could not calculate referral earnings.' });
          }
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [valid, key, amount, investedDate, rate, payoutDay]);

  const current = result?.key === key ? result : null;
  const data = current?.data ?? null;

  return (
    <div className="accrual-preview referral-preview" aria-live="polite">
      <h4>Referral Earnings</h4>
      {!valid ? (
        <p>Enter the amount, investment date, and referral rate to calculate earnings.</p>
      ) : current?.error ? (
        <p className="referral-preview-error">{current.error}</p>
      ) : !data ? (
        <p>Calculating…</p>
      ) : (
        <>
          <p>
            {data.months > 0
              ? `${data.months} monthly credit${data.months === 1 ? '' : 's'} for ${referrerName} (${
                  data.months === 1
                    ? formatDate(data.first_credit_on)
                    : `${formatDate(data.first_credit_on)} to ${formatDate(data.last_credit_on ?? '')}`
                }) will be added on approval. Credits continue monthly while the investment is active.`
              : `No months have been completed yet. The first credit for ${referrerName} is on ${formatDate(data.first_credit_on)}, and credits continue monthly while the investment is active.`}
          </p>
          <ul>
            <li>
              <span>Monthly gross ({formatTdsRate(data.referral_rate)})</span>
              <strong>{money(data.monthly_gross)}</strong>
            </li>
            <li>
              <span>Monthly TDS ({formatTdsRate(data.tds_rate)})</span>
              <strong className="debit">-{money(data.monthly_tds)}</strong>
            </li>
            <li>
              <span>Monthly net</span>
              <strong>{money(data.monthly_net)}</strong>
            </li>
            {data.months > 0 ? (
              <>
                <li>
                  <span>Months earned so far</span>
                  <strong>{data.months}</strong>
                </li>
                <li>
                  <span>Total gross</span>
                  <strong>{money(data.total_gross)}</strong>
                </li>
                <li>
                  <span>Total TDS</span>
                  <strong className="debit">-{money(data.total_tds)}</strong>
                </li>
                <li>
                  <span>Total net to referrer</span>
                  <strong className="credit">{money(data.total_net)}</strong>
                </li>
              </>
            ) : null}
          </ul>
        </>
      )}
    </div>
  );
}
