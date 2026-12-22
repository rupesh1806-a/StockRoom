import { useEffect, useState, type FormEvent } from 'react';
import { createRecall, getRecalls, type Item, type Recall } from './api';
import ItemPicker from './ItemPicker';
import { canRecall, type Role } from './roles';

type Props = { token: string; role: Role | null; stockVersion: number; onLogout: () => void };

// Batch recall: one action blocks the batch at every site, including stock on the van.
// The list shows each site holding the batch (warehouse included) so every store knows what to pull.
export default function RecallsPage({ token, role, stockVersion, onLogout }: Props) {
  const [recalls, setRecalls] = useState<Recall[]>([]);
  const [batchNumber, setBatchNumber] = useState('');
  const [reason, setReason] = useState('');
  const [item, setItem] = useState<Item | null>(null); // only needed if two medicines share the batch number
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function fail(err: Error) {
    if (err.message === 'LOGIN_EXPIRED') onLogout();
    else setError(err.message);
  }

  useEffect(() => {
    getRecalls(token)
      .then(setRecalls)
      .catch((err: Error) => (err.message === 'LOGIN_EXPIRED' ? onLogout() : setError(err.message)));
  }, [token, stockVersion, onLogout]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setMessage('');
    setError('');
    if (!batchNumber.trim() || reason.trim().length < 3) {
      setError('Enter the batch number and a reason');
      return;
    }
    try {
      const r = await createRecall(token, batchNumber.trim(), reason.trim(), item?.id);
      setMessage(`Batch ${r.batchNumber} (${r.itemName}) is recalled and blocked at every site. ${r.total} units to pull.`);
      setBatchNumber('');
      setReason('');
      setItem(null);
      setRecalls(await getRecalls(token));
    } catch (err) {
      fail(err as Error);
    }
  }

  const date = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Recalls</h2>
          <span className="muted">A recalled batch cannot be issued, dispatched, received or taken in again, at any site.</span>
        </div>
        <button className="btn btn-light" onClick={() => window.print()}>Print list</button>
      </div>

      {!canRecall(role) && (
        <div className="card muted" style={{ marginBottom: 16 }}>Your role can see the recall list but cannot recall a batch.</div>
      )}
      {canRecall(role) && (
        <form className="card form-grid" onSubmit={handleSubmit}>
          <label>Batch number
            <input className="input" value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} />
          </label>
          <label className="wide">Reason
            <input className="input" placeholder="e.g. Supplier recall notice" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <label className="wide">Medicine (only if asked)
            <ItemPicker token={token} value={item} onChange={setItem} />
          </label>
          <button className="btn" type="submit">Recall batch</button>
        </form>
      )}

      {message && <div className="success">{message}</div>}
      {error && <div className="error">{error}</div>}

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Recalled</th><th>Medicine</th><th>Batch</th><th>Reason</th><th>Where it is (units)</th><th>Total</th></tr>
            </thead>
            <tbody>
              {recalls.map((r) => (
                <tr key={r.batchId}>
                  <td>{date(r.recalledAt)}</td>
                  <td><strong>{r.itemName}</strong></td>
                  <td className="code">{r.batchNumber}</td>
                  <td>{r.reason}</td>
                  <td>
                    {r.atSites.map((s) => <div key={s.siteId}>{s.site}: {s.quantity.toLocaleString('en-IN')}</div>)}
                    {r.inTransit.map((t, i) => <div key={i}>On the van {t.from} → {t.to}: {t.quantity.toLocaleString('en-IN')}</div>)}
                    {r.total === 0 && <span className="muted">No stock left</span>}
                  </td>
                  <td>{r.total.toLocaleString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {recalls.length === 0 && <p className="empty">No recalled batches</p>}
        </div>
      </div>
    </>
  );
}
