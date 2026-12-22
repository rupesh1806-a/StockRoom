import { useEffect, useState, type FormEvent } from 'react';
import { createTransfer, getTransfers, transferStep, type Item, type Site, type Transfer } from './api';
import { canRecall, type Role } from './roles';
import ItemPicker from './ItemPicker';

type Props = { token: string; role: Role | null; sites: Site[]; stockVersion: number; onLogout: () => void };

// Transfers between sites: create (batches picked by FEFO), dispatch, receive
export default function TransfersPage({ token, role, sites, stockVersion, onLogout }: Props) {
  const [list, setList] = useState<Transfer[]>([]);
  const [fromSiteId, setFromSiteId] = useState('');
  const [toSiteId, setToSiteId] = useState('');
  const [item, setItem] = useState<Item | null>(null);
  const [quantity, setQuantity] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  const code = (id: string) => sites.find((s) => s.id === id)?.code ?? '?';

  function fail(err: Error) {
    if (err.message === 'LOGIN_EXPIRED') onLogout();
    else { setError(err.message); setMessage(''); }
  }

  useEffect(() => {
    getTransfers(token).then(setList).catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, stockVersion, reload]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!item || !fromSiteId || !toSiteId || !Number(quantity)) { setError('Fill in all fields'); return; }
    try {
      const t = await createTransfer(token, fromSiteId, toSiteId, item.id, Number(quantity));
      setMessage(`Draft created: ${t.lines.length} batch line(s), earliest expiry first`);
      setError('');
      setItem(null);
      setQuantity('');
      setReload((n) => n + 1);
    } catch (err) { fail(err as Error); }
  }

  async function step(id: string, s: 'dispatch' | 'receive' | 'return') {
    try {
      await transferStep(token, id, s);
      setMessage({
        dispatch: 'Dispatched: stock is now in transit',
        receive: 'Received: stock added to the receiving site',
        return: 'Returned: the recalled stock is back at the sending site',
      }[s]);
      setError('');
      setReload((n) => n + 1);
    } catch (err) { fail(err as Error); }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Transfers</h2>
          <span className="muted">Move stock between sites. Batches are picked earliest expiry first.</span>
        </div>
      </div>

      <form className="card form-grid" onSubmit={handleCreate}>
        <label>From
          <select className="select" value={fromSiteId} onChange={(e) => setFromSiteId(e.target.value)}>
            <option value="">Choose site</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </select>
        </label>
        <label>To
          <select className="select" value={toSiteId} onChange={(e) => setToSiteId(e.target.value)}>
            <option value="">Choose site</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </select>
        </label>
        <label className="wide">Medicine
          <ItemPicker token={token} value={item} onChange={setItem} />
        </label>
        <label>Quantity (units)
          <input className="input" type="number" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </label>
        <button className="btn" type="submit">Create transfer</button>
      </form>

      {message && <div className="success">{message}</div>}
      {error && <div className="error">{error}</div>}

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Date</th><th>From → To</th><th>Medicine (batch)</th><th>Qty</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id}>
                  <td>{new Date(t.createdAt).toLocaleDateString('en-IN')}</td>
                  <td>{code(t.fromSiteId)} → {code(t.toSiteId)}</td>
                  <td>{t.lines.map((l) => <div key={l.id}>{l.name}</div>)}</td>
                  <td>{t.lines.map((l) => <div key={l.id}>{l.quantity}</div>)}</td>
                  <td>
                    <span className={`status ${t.status.toLowerCase()}`}>{t.status}</span>
                    {t.recallReturn && <span className="status rejected">Recall</span>}
                    <div className="muted small">
                      {[t.createdBy && `Created: ${t.createdBy}`, t.dispatchedBy && `Dispatched: ${t.dispatchedBy}`,
                        t.receivedBy && `Received: ${t.receivedBy}`, t.returnedBy && `Returned: ${t.returnedBy}`].filter(Boolean).join(' · ')}
                    </div>
                  </td>
                  <td>
                    {t.status === 'DRAFT' && <button className="btn btn-small" onClick={() => step(t.id, 'dispatch')}>Dispatch</button>}
                    {t.status === 'DISPATCHED' && <button className="btn btn-small" onClick={() => step(t.id, 'receive')}>Receive</button>}
                    {/* Recalled stock on the van goes back to the sending site (recall roles only) */}
                    {t.status === 'DISPATCHED' && !t.recallReturn && canRecall(role) && (
                      <button className="btn btn-small btn-light" onClick={() => step(t.id, 'return')}>Return to sender</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length === 0 && <p className="empty">No transfers yet</p>}
        </div>
      </div>
    </>
  );
}
