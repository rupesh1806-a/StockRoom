import { useEffect, useState, type FormEvent } from 'react';
import { createRecall, getRecalls, sendRecalledToWarehouse, type Item, type Recall, type Site } from './api';
import ItemPicker from './ItemPicker';
import { canRecall, type Role } from './roles';

type Props = { token: string; role: Role | null; sites: Site[]; stockVersion: number; onLogout: () => void };

// Batch recall: one action blocks the batch at every site, including stock on the van.
// The list shows each site holding the batch (warehouse included) so every store knows what to pull.
export default function RecallsPage({ token, role, sites, stockVersion, onLogout }: Props) {
  const warehouse = sites.find((s) => s.type === 'WAREHOUSE');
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

  // A store's recalled stock goes to the warehouse as a recall transfer (then Dispatch and Receive on Transfers)
  async function sendToWarehouse(r: Recall, siteId: string, site: string, quantity: number) {
    if (!warehouse) return;
    setMessage('');
    setError('');
    try {
      await sendRecalledToWarehouse(token, siteId, warehouse.id, r.batchId, quantity);
      setMessage(`Recall transfer created: ${quantity} units of ${r.batchNumber} from ${site} to ${warehouse.code}. Dispatch and receive it on the Transfers page.`);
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
              <tr><th>Recalled</th><th>Medicine</th><th>Batch</th><th>Status</th><th>Reason</th><th>Where it is (units)</th><th>Total</th></tr>
            </thead>
            <tbody>
              {recalls.map((r) => (
                <tr key={r.batchId}>
                  <td>{date(r.recalledAt)}</td>
                  <td><strong>{r.itemName}</strong></td>
                  <td className="code">{r.batchNumber}</td>
                  {/* Recalled stock stays blocked wherever it is, the warehouse included */}
                  <td><span className="status rejected">Blocked at all sites</span></td>
                  <td>{r.reason}</td>
                  <td>
                    {r.atSites.map((s) => (
                      <div key={s.siteId} className="recall-site">
                        <span>{s.site}: {s.quantity.toLocaleString('en-IN')} <span className="muted small">blocked</span></span>
                        {canRecall(role) && warehouse && s.siteId !== warehouse.id && (
                          <button className="btn btn-small btn-light" onClick={() => sendToWarehouse(r, s.siteId, s.site, s.quantity)}>
                            Send to warehouse
                          </button>
                        )}
                      </div>
                    ))}
                    {r.inTransit.map((t, i) => <div key={i}>On the van {t.from} → {t.to}: {t.quantity.toLocaleString('en-IN')} <span className="muted small">blocked</span></div>)}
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

      {/* For each recalled batch: customers who already got it, and blocked attempts since the recall */}
      {recalls.map((r) => (
        <div className="card" key={`detail-${r.batchId}`}>
          <h3>{r.itemName} · {r.batchNumber}</h3>

          <p className="muted">Already issued to customers (before the recall), for the stores to follow up</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Date</th><th>Store</th><th>Qty</th><th>Issued by</th><th>Patient</th><th>Prescriber</th></tr>
              </thead>
              <tbody>
                {r.customerIssues.map((c) => (
                  <tr key={c.issueId}>
                    <td>{date(c.date)}</td>
                    <td>{c.site}</td>
                    <td>{c.quantity}</td>
                    <td>{c.issuedBy}</td>
                    <td>
                      {c.patientMissing
                        ? <span className="status rejected">Patient details missing</span>
                        : c.patientName ? <>{c.patientName}<div className="muted small">{c.patientAddress}</div></> : '-'}
                    </td>
                    <td>{c.prescriberName ? `${c.prescriberName} (${c.prescriberRegNo})` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {r.customerIssues.length === 0 && <p className="empty">None issued to customers</p>}
          </div>

          <p className="muted">Blocked attempts after the recall</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Date and time</th><th>Site</th><th>Tried to</th><th>Qty</th><th>Staff</th><th>Role</th></tr>
              </thead>
              <tbody>
                {r.blockedAttempts.map((b, i) => (
                  <tr key={i}>
                    <td>{new Date(b.date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                    <td>{b.site}</td>
                    <td>{b.action.toLowerCase()}</td>
                    <td>{b.quantity}</td>
                    <td>{b.staff}</td>
                    <td>{b.role.replace('_', ' ').toLowerCase()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {r.blockedAttempts.length === 0 && <p className="empty">No blocked attempts</p>}
          </div>
        </div>
      ))}
    </>
  );
}
