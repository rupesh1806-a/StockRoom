import { useEffect, useState } from 'react';
import { getStock, type StockResult } from './api';

type Props = {
  token: string;
  item: { id: string; name: string };
  onClose: () => void;
  onLogout: () => void;
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function BatchesPanel({ token, item, onClose, onLogout }: Props) {
  const [data, setData] = useState<StockResult | null>(null);
  const [error, setError] = useState('');

  // Load the batches of this one medicine
  useEffect(() => {
    getStock(token, item.id)
      .then(setData)
      .catch((err: Error) => {
        if (err.message === 'LOGIN_EXPIRED') onLogout();
        else setError(err.message);
      });
  }, [token, item.id, onLogout]);

  // Close with the Esc key
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Only batches that still have stock, earliest expiry first (FEFO order)
  const lines = (data?.lines ?? [])
    .filter((l) => l.quantity > 0)
    .sort((a, b) => a.expiry.localeCompare(b.expiry) || a.site.localeCompare(b.site));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="overlay" onClick={onClose}>
      <div className="panel" role="dialog" aria-label={`Batches of ${item.name}`} onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <div>
            <h3>{item.name}</h3>
            {data && (
              <span className="muted">
                Total {data.total.toLocaleString('en-IN')} units
                {data.inTransit > 0 && ` · ${data.inTransit.toLocaleString('en-IN')} in transit`}
              </span>
            )}
          </div>
          <button className="eye-btn panel-close" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {error && <div className="error">{error}</div>}
        {!data && !error && <p className="muted">Loading…</p>}
        {data && lines.length === 0 && <p className="empty">No stock in any batch</p>}

        {lines.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Site</th><th>Batch</th><th>Expiry</th><th>Units</th></tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={`${l.site}-${l.batchNumber}`}>
                    <td><strong>{l.site}</strong></td>
                    <td className="code">{l.batchNumber}</td>
                    <td className={l.expiry.slice(0, 10) < today ? 'exp-soon' : undefined}>
                      {formatDate(l.expiry)}
                    </td>
                    <td>{l.quantity.toLocaleString('en-IN')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}