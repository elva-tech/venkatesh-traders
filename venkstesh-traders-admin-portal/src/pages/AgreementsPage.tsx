import { useCallback, useEffect, useState } from 'react';
import { FileDown } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { AgreementDetailsModal } from '../components/AgreementDetailsModal';
import { AppHeader } from '../components/AppHeader';
import { EmptyState, ErrorBanner } from '../components/States';
import { TablePager } from '../components/TablePager';
import type { AdminOutletContext } from '../layouts/AdminLayout';
import {
  downloadAgreementDocx,
  getInvestmentAgreement,
  saveInvestmentAgreement,
} from '../services/agreementService';
import { listAgreements } from '../services/agreementListService';
import type { AgreementInputs, AgreementListFilter, AgreementListRow } from '../types/admin';
import {
  displayCustomerId,
  formatDate,
  formatInr,
  formatMobile,
  formatPercent,
  maskBankAccount,
} from '../utils/format';

const PAGE_SIZE = 10;

const FILTERS: { id: AgreementListFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'running', label: 'Running' },
  { id: 'expired', label: 'Expired' },
  { id: 'closed', label: 'Closed' },
  { id: 'renewed', label: 'Renewed' },
];

function renewalLabel(row: AgreementListRow): string {
  if (row.agreement_status === 'closed') return 'Closed';
  if (row.agreement_status === 'expired') return 'Expired';
  if (row.renewal_in_days === 0) return 'Today';
  return `${row.renewal_in_days} day${row.renewal_in_days === 1 ? '' : 's'}`;
}

function statusLabel(status: AgreementListRow['agreement_status']): string {
  if (status === 'expired') return 'Expired';
  if (status === 'closed') return 'Closed';
  return 'Running';
}

function canDownload(row: AgreementListRow): boolean {
  return row.renewed || row.agreement_status === 'running';
}

function downloadRenewalId(row: AgreementListRow): string | null {
  return row.renewed ? row.renewal_id : null;
}

export function AgreementsPage() {
  const { onOpenMenu } = useOutletContext<AdminOutletContext>();
  const [filter, setFilter] = useState<AgreementListFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AgreementListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AgreementListRow | null>(null);
  const [downloadRow, setDownloadRow] = useState<AgreementListRow | null>(null);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await listAgreements({ filter, search, page, pageSize: PAGE_SIZE });
      setRows(result.rows);
      setTotal(result.total);
    } catch (err) {
      setRows([]);
      setTotal(0);
      setError(err instanceof Error ? err.message : 'Could not load agreements');
    } finally {
      setIsLoading(false);
    }
  }, [filter, page, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);

  async function downloadAgreement(row: AgreementListRow) {
    if (!canDownload(row)) return;
    const renewalId = downloadRenewalId(row);
    if (row.renewed && !renewalId) return;
    setDownloadBusy(true);
    setDownloadError(null);
    setNotice(null);
    try {
      const payload = await getInvestmentAgreement(row.id, renewalId);
      if (!payload) {
        setDownloadRow(row);
        return;
      }
      await downloadAgreementDocx(payload);
      setNotice(row.renewed ? 'Renewal agreement downloaded.' : 'Agreement downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not download the agreement');
    } finally {
      setDownloadBusy(false);
    }
  }

  async function onGenerateAgreement(inputs: AgreementInputs) {
    if (!downloadRow) return;
    const renewalId = downloadRenewalId(downloadRow);
    if (downloadRow.renewed && !renewalId) return;
    setDownloadBusy(true);
    setDownloadError(null);
    try {
      const payload = await saveInvestmentAgreement({
        investmentId: downloadRow.id,
        branch: inputs.branch,
        chequeNo: inputs.chequeNo,
        chequeBankName: inputs.chequeBankName,
        chequeBankAddress: inputs.chequeBankAddress,
        renewalId,
      });
      await downloadAgreementDocx(payload);
      setDownloadRow(null);
      setNotice(
        downloadRow.renewed
          ? 'Renewal agreement generated and downloaded.'
          : 'Agreement generated and downloaded.'
      );
      await load();
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Could not generate the agreement');
    } finally {
      setDownloadBusy(false);
    }
  }

  return (
    <>
      <AppHeader
        title="Agreements"
        subtitle="Running, expired, and renewed fund agreements."
        showSearch
        searchValue={searchInput}
        searchPlaceholder="Search customer, ID, investment..."
        onSearchChange={setSearchInput}
        onOpenMenu={onOpenMenu}
      />

      {notice ? <div className="notice-box success">{notice}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

      <section className="table-shell">
        <div className="table-toolbar">
          <div className="filter-tabs">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`filter-tab${filter === item.id ? ' active' : ''}`}
                onClick={() => {
                  setFilter(item.id);
                  setPage(1);
                  setSelected(null);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <div className="state-box">Loading agreements…</div>
        ) : rows.length === 0 ? (
          <EmptyState
            title={search.trim() ? 'No matching agreements' : 'No agreements'}
            message={
              search.trim()
                ? `No agreements match “${search.trim()}”.`
                : 'Approved investments appear here as agreements.'
            }
          />
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table agreements-table">
              <thead>
                <tr>
                  <th>CUSTOMER</th>
                  <th>CUSTOMER ID</th>
                  <th>INVESTMENT</th>
                  <th>INVESTED DATE</th>
                  <th>PRINCIPAL</th>
                  <th>RENEWAL IN</th>
                  <th>STATUS</th>
                  <th>DOWNLOAD</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} onClick={() => setSelected(row)}>
                    <td>{row.customer_name}</td>
                    <td>{displayCustomerId(row.customer_id)}</td>
                    <td>{row.investment_code || '—'}</td>
                    <td>{formatDate(row.invested_date)}</td>
                    <td>{formatInr(row.fund_amount)}</td>
                    <td>{renewalLabel(row)}</td>
                    <td>
                      <span className={`status-pill ${row.agreement_status === 'running' ? 'approved' : row.agreement_status === 'expired' ? 'pending' : 'inactive'}`}>
                        {statusLabel(row.agreement_status)}
                      </span>
                    </td>
                    <td>
                      {canDownload(row) ? (
                        <button
                          type="button"
                          className="ghost-btn"
                          disabled={downloadBusy}
                          onClick={(event) => {
                            event.stopPropagation();
                            void downloadAgreement(row);
                          }}
                        >
                          <FileDown size={16} /> Download
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="table-footer">
          <span>{total === 0 ? '0 agreements' : `Showing ${from}–${to} of ${total}`}</span>
          <TablePager page={page} pageCount={pageCount} total={total} onPageChange={setPage} />
        </div>
      </section>

      {selected ? (
        <div className="modal-backdrop" onClick={() => setSelected(null)}>
          <section className="customer-modal" onClick={(event) => event.stopPropagation()}>
            <header className="customer-modal-head">
              <div>
                <h2>{selected.customer_name}</h2>
                <p>
                  {displayCustomerId(selected.customer_id)} · {selected.investment_code || 'Agreement'}
                </p>
              </div>
              <button type="button" className="modal-close" onClick={() => setSelected(null)} aria-label="Close">
                ×
              </button>
            </header>
            <div className="detail-stack" style={{ padding: '16px 0' }}>
              <article className="detail-card">
                <h3>Agreement</h3>
                <div className="detail-grid">
                  <div className="detail-field"><span>STATUS</span><p>{statusLabel(selected.agreement_status)}</p></div>
                  <div className="detail-field"><span>RENEWAL IN</span><p>{renewalLabel(selected)}</p></div>
                  <div className="detail-field"><span>INVESTED DATE</span><p>{formatDate(selected.invested_date)}</p></div>
                  <div className="detail-field"><span>AGREEMENT END</span><p>{formatDate(selected.agreement_end)}</p></div>
                  <div className="detail-field"><span>PRINCIPAL</span><p>{formatInr(selected.fund_amount)}</p></div>
                  <div className="detail-field"><span>PLAN</span><p>{selected.plan_name}</p></div>
                  <div className="detail-field"><span>INTEREST RATE</span><p>{formatPercent(selected.interest_rate)}</p></div>
                  <div className="detail-field"><span>TDS</span><p>{formatPercent(selected.tds_percent)}</p></div>
                  <div className="detail-field"><span>INVESTMENT STATUS</span><p>{selected.investment_status}</p></div>
                  <div className="detail-field"><span>RENEWED</span><p>{selected.renewed ? 'Yes' : 'No'}</p></div>
                </div>
              </article>
              <article className="detail-card">
                <h3>Customer</h3>
                <div className="detail-grid">
                  <div className="detail-field"><span>NAME</span><p>{selected.customer_name}</p></div>
                  <div className="detail-field"><span>CUSTOMER ID</span><p>{displayCustomerId(selected.customer_id)}</p></div>
                  <div className="detail-field"><span>MOBILE</span><p>{selected.mobile_number ? formatMobile(selected.mobile_number) : '—'}</p></div>
                  <div className="detail-field"><span>EMAIL</span><p>{selected.email_address || '—'}</p></div>
                  <div className="detail-field"><span>ADDRESS</span><p>{selected.address || '—'}</p></div>
                  <div className="detail-field"><span>NOMINEE</span><p>{selected.nominee_name ? `${selected.nominee_name}${selected.nominee_relationship ? ` · ${selected.nominee_relationship}` : ''}` : '—'}</p></div>
                </div>
              </article>
              <article className="detail-card">
                <h3>Payout and document</h3>
                <div className="detail-grid">
                  <div className="detail-field"><span>BANK</span><p>{maskBankAccount(selected.bank_name, selected.account_number)}</p></div>
                  <div className="detail-field"><span>IFSC</span><p>{selected.ifsc_code || '—'}</p></div>
                  <div className="detail-field"><span>BRANCH</span><p>{selected.branch || '—'}</p></div>
                  <div className="detail-field"><span>AGREEMENT DATE</span><p>{selected.agreement_date ? formatDate(selected.agreement_date) : '—'}</p></div>
                  <div className="detail-field"><span>PERIOD FROM</span><p>{selected.period_from ? formatDate(selected.period_from) : '—'}</p></div>
                  <div className="detail-field"><span>PERIOD TO</span><p>{selected.period_to ? formatDate(selected.period_to) : '—'}</p></div>
                  <div className="detail-field"><span>CHEQUE NO</span><p>{selected.cheque_no || '—'}</p></div>
                  <div className="detail-field"><span>CHEQUE BANK</span><p>{selected.cheque_bank_name || '—'}</p></div>
                  <div className="detail-field"><span>RENEWAL REQUEST</span><p>{selected.renewal_status || 'None'}</p></div>
                  <div className="detail-field"><span>RENEWAL REQUESTED</span><p>{selected.renewal_requested_on ? formatDate(selected.renewal_requested_on) : '—'}</p></div>
                </div>
                {canDownload(selected) ? (
                  <div className="decision-actions" style={{ marginTop: 16 }}>
                    <button
                      type="button"
                      className="ghost-btn"
                      disabled={downloadBusy}
                      onClick={() => void downloadAgreement(selected)}
                    >
                      <FileDown size={16} />{' '}
                      {selected.renewed ? 'Download renewal agreement' : 'Download Agreement (Word)'}
                    </button>
                  </div>
                ) : null}
              </article>
            </div>
          </section>
        </div>
      ) : null}

      <AgreementDetailsModal
        open={downloadRow !== null}
        title={downloadRow?.renewed ? 'Generate Renewal Agreement' : 'Generate Loan Agreement'}
        confirmLabel="Generate & Download"
        busy={downloadBusy}
        error={downloadError}
        onClose={() => {
          setDownloadRow(null);
          setDownloadError(null);
        }}
        onConfirm={(inputs) => void onGenerateAgreement(inputs)}
      />
    </>
  );
}
