import { useEffect, useState } from 'react';
import { createCount, decideCount, getCounts, getStock, type Count, type Item, type Site, type StockLine } from './api';
import ItemPicker from './ItemPicker';
import { canApprove, canReject, type Role } from './roles';

type Props = { token: string; role: Role | null; sites: Site[]; stockVersion: number; onLogout: () => void };

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

// Counts: count part of a site, then a manager approves or rejects the difference
export default function CountsPage({ token, role, sites, stockVersion, onLogout }: Props) {
  const [list, setList] = useState<Count[]>([]);
  const [siteId, setSiteId] = useState('');
  const [item, setItem] = useState<Item | null>(null);
  const [batches, setBatches] = useState<StockLine[]>([]);
  const [counted, setCounted] = useState<Record<string, string>>({}); // batchId -> what was found
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  const code = (id: string) => sites.find((s) => s.id === id)?.code ?? '?';

  function fail(err: Error) {
    if (err.message === 'LOGIN_EXPIRED') onLogout();
    else { setError(err.message); setMessage(''); }
  }

  useEffect(() => {
    getCounts(token).then(setList).catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, stockVersion, reload]);

  // Batches of the chosen medicine at the chosen site (the counter sees batch and expiry, not the quantity: R24)
  useEffect(() => {
    setCounted({});
    if (!item || !siteId) { setBatches([]); return; }
    getStock(token, item.id)
      .then((r) => setBatches(r.lines.filter((l) => l.siteId === siteId)))
      .catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, item, siteId]);

  async function handleSave() {
    const lines = batches
      .filter((b) => counted[b.batchId] !== undefined && counted[b.batchId] !== '')
      .map((b) => ({ batchId: b.batchId, countedQty: Number(counted[b.batchId]) }));
    if (lines.length === 0) { setError('Enter what you found for at least one batch'); return; }
    try {
      const c = await createCount(token, siteId, lines);
      setMessage(c.status === 'APPROVED' ? 'Count saved: no difference' : 'Count saved: waiting for approval');
      setError('');
      setItem(null);
      setReload((n) => n + 1);
    } catch (err) { fail(err as Error); }
  }

  async function decide(id: string, action: 'approve' | 'reject') {
    const reason = window.prompt(action === 'approve' ? 'Reason for the adjustment' : 'Reason for rejecting');
    if (!reason) return;
    try {
      await decideCount(token, id, action, reason);
      setMessage(action === 'approve' ? 'Approved: stock adjusted' : 'Rejected: no stock change');
      setError('');
      setReload((n) => n + 1);
    } catch (err) { fail(err as Error); }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Counts</h2>
          <span className="muted">Count a few medicines at a time. Differences change stock only after approval.</span>
        </div>
      </div>

      <div className="card form-grid">
        <label>Site
          <select className="select" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Choose site</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </select>
        </label>
        <label className="wide">Medicine
          <ItemPicker token={token} value={item} onChange={setItem} />
        </label>
      </div>

      {item && siteId && (
        <div className="card">
          {batches.length === 0 && <p className="empty">No batches of this medicine at this site</p>}
          {batches.length > 0 && (
            <>
              <table>
                <thead><tr><th>Batch</th><th>Expiry</th><th>Found on shelf</th></tr></thead>
                <tbody>
                  {batches.map((b) => (
                    <tr key={b.batchId}>
                      <td className="code">{b.batchNumber}</td>
                      <td>{formatDate(b.expiry)}</td>
                      <td>
                        <input className="input input-small" type="number" min="0" value={counted[b.batchId] ?? ''}
                          onChange={(e) => setCounted({ ...counted, [b.batchId]: e.target.value })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button className="btn" onClick={handleSave}>Save count</button>
            </>
          )}
        </div>
      )}

      {message && <div className="success">{message}</div>}
      {error && <div className="error">{error}</div>}

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Date</th><th>Site</th><th>Medicine (batch)</th><th>Counted</th><th>System</th><th>Difference</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id}>
                  <td>{formatDate(c.createdAt)}</td>
                  <td>{code(c.siteId)}</td>
                  <td>{c.lines.map((l) => <div key={l.id}>{l.itemName} ({l.batchNumber})</div>)}</td>
                  <td>{c.lines.map((l) => <div key={l.id}>{l.countedQty}</div>)}</td>
                  <td>{c.lines.map((l) => <div key={l.id}>{l.expectedQty ?? '-'}</div>)}</td>
                  <td>{c.lines.map((l) => <div key={l.id}>{l.difference === undefined ? '-' : l.difference > 0 ? `+${l.difference}` : l.difference}</div>)}</td>
                  <td>
                    <span className={`status ${c.status.toLowerCase()}`}>{c.status}</span>
                    {c.status === 'PENDING' && c.needsSeniorApproval && <div className="muted small">Needs warehouse manager or admin</div>}
                  </td>
                  <td>
                    {c.status === 'PENDING' && (
                      <>
                        {canApprove(role, c.needsSeniorApproval) && (
                          <button className="btn btn-small" onClick={() => decide(c.id, 'approve')}>Approve</button>
                        )}{' '}
                        {canReject(role) && (
                          <button className="btn btn-small btn-light" onClick={() => decide(c.id, 'reject')}>Reject</button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length === 0 && <p className="empty">No counts yet</p>}
        </div>
      </div>
    </>
  );
}
