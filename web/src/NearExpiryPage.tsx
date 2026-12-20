import { useEffect, useState } from 'react';
import { getReturns, type ReturnList } from './api';

type Props = { token: string; siteId: string; stockVersion: number; onLogout: () => void };

// Return-to-supplier list: stock within 60 days of expiry (client rule), and stock already expired
export default function NearExpiryPage({ token, siteId, stockVersion, onLogout }: Props) {
  const [rows, setRows] = useState<ReturnList['rows']>([]);
  const [suppliers, setSuppliers] = useState<ReturnList['suppliers']>([]);
  const [days, setDays] = useState(60);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10)); // list "as on" this date
  const [error, setError] = useState('');

  useEffect(() => {
    if (!date) return;
    getReturns(token, date, siteId)
      .then((r) => { setRows(r.rows); setSuppliers(r.suppliers); setDays(r.days); setError(''); })
      .catch((err: Error) => (err.message === 'LOGIN_EXPIRED' ? onLogout() : setError(err.message)));
  }, [token, siteId, date, stockVersion, onLogout]);

  const expired = rows.filter((r) => r.expired);
  const units = rows.reduce((sum, r) => sum + r.quantity, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Near expiry</h2>
          <span className="muted">Return-to-supplier list: stock expiring within {days} days of the date. Use the Site picker at the top.</span>
        </div>
        <div className="head-actions">
          <label className="muted">As on
            <input className="input input-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <button className="btn btn-light" onClick={() => window.print()}>Print list</button>
        </div>
      </div>

      <div className="stats">
        <div className="stat warn"><div className="stat-label">Batches on the list</div><div className="stat-value">{rows.length}</div></div>
        <div className="stat bad"><div className="stat-label">Already expired</div><div className="stat-value">{expired.length}</div></div>
        <div className="stat"><div className="stat-label">Units to return</div><div className="stat-value">{units.toLocaleString('en-IN')}</div></div>
        <div className="stat"><div className="stat-label">Suppliers</div><div className="stat-value">{suppliers.length}</div></div>
      </div>

      {error && <div className="error">{error}</div>}

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Expiry</th><th>Site</th><th>Medicine</th><th>Batch</th><th>Supplier</th><th>Units</th><th>Cost / pack</th></tr>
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
                  <td>{r.costPerPack === null ? '-' : `₹${r.costPerPack.toFixed(2)}`}</td>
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
