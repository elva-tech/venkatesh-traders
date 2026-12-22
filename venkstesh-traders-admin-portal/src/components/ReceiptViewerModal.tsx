import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  getAdminInvestmentReceiptUrl,
  uploadAdminInvestmentReceipt,
} from '../services/investmentReceiptService';

type Props = {
  investmentId: string | null;
  onClose: () => void;
  onUploaded?: () => void;
};

export function ReceiptViewerModal({ investmentId, onClose, onUploaded }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [missing, setMissing] = useState(false);

  const loadReceipt = async (id: string) => {
    setLoading(true);
    setError(null);
    setUrl(null);
    setMissing(false);
    try {
      const signedUrl = await getAdminInvestmentReceiptUrl(id);
      setUrl(signedUrl);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Receipt could not be opened.';
      setError(message);
      setMissing(message === 'No receipt uploaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!investmentId) {
      setUrl(null);
      setError(null);
      setMissing(false);
      return;
    }
    void loadReceipt(investmentId);
  }, [investmentId]);

  if (!investmentId) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="receipt-viewer"
        role="dialog"
        aria-labelledby="receipt-viewer-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="create-customer-head">
          <h2 id="receipt-viewer-title">Payment Receipt</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="receipt-viewer-body">
          {loading ? <p className="state-box">Loading receipt…</p> : null}
          {error ? <div className="error-box">{error}</div> : null}
          {url ? <img src={url} alt="Investment payment receipt" /> : null}
          {missing ? (
            <label className="create-field receipt-upload-field">
              <span>Upload payment receipt</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic"
                disabled={uploading}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file || !investmentId) return;
                  setUploading(true);
                  setError(null);
                  void uploadAdminInvestmentReceipt(investmentId, file)
                    .then(async () => {
                      onUploaded?.();
                      await loadReceipt(investmentId);
                    })
                    .catch((err) => {
                      setError(err instanceof Error ? err.message : 'Receipt could not be uploaded.');
                    })
                    .finally(() => setUploading(false));
                }}
              />
              <small>
                {uploading
                  ? 'Uploading receipt…'
                  : 'Choose the PNG or other receipt image. After upload it cannot be replaced.'}
              </small>
            </label>
          ) : null}
        </div>
      </div>
    </div>
  );
}
