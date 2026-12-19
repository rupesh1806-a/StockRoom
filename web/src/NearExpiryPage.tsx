import { useEffect, useState } from 'react';
import { getNearExpiry, type NearExpiryRow } from './api';

type Props = { token: string; siteId: string; stockVersion: number; onLogout: () => void };

// Return-to-supplier list: stock within 60 days of expiry (client rule), and stock already expired
export default function NearExpiryPage({ token, siteId, stockVersion, onLogout }: Props) {
  const [rows, setRows] = useState<NearExpiryRow[]>([]);
  const [days, setDays] = useState(60);
  const [error, setError] = useState('');

  useEffect(() => {
    getNearExpiry(token, siteId)
      .then((r) => { setRows(r.rows); setDays(r.days); setError(''); })
      .catch((err: Error) => (err.message === 'LOGIN_EXPIRED' ? onLogout() : setError(err.message)));
  }, [token, siteId, stockVersion, onLogout]);

  const expired = rows.filter((r) => r.expired);
  const units = rows.reduce((sum, r) => sum + r.quantity, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Near expiry</h2>
          <span className="muted">Return-to-supplier list: stock expiring within {days} days. Use the Site picker at the top.</span>
        </div>
        <button className="btn btn-light" onClick={() => window.print()}>Print list</button>
      </div>

      <div className="stats">
        <div className="stat warn"><div className="stat-label">Batches on the list</div><div className="stat-value">{rows.length}</div></div>
        <div className="stat bad"><div className="stat-label">Already expired</div><div className="stat-value">{expired.length}</div></div>
        <div className="stat"><div className="stat-label">Units to return</div><div className="stat-value">{units.toLocaleString('en-IN')}</div></div>
      </div>

      {error && <div className="error">{error}</div>}

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Expiry</th><th>Site</th><th>Medicine</th><th>Batch</th><th>Supplier</th><th>Units</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="exp-soon">
                    {new Date(r.expiry).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    {r.expired && <span className="status rejected">Expired</span>}
                  </td>
                  <td>{r.site}</td>
                  <td><strong>{r.itemName}</strong></td>
                  <td className="code">{r.batchNumber}</td>
                  <td>{r.supplierName ?? '-'}</td>
                  <td>{r.quantity.toLocaleString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="empty">Nothing expiring soon</p>}
        </div>
      </div>
    </>
  );
}
