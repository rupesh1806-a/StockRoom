import { useEffect, useState, type FormEvent } from 'react';
import { createPurchaseOrder, getPurchaseOrders, receiveStock, type Item, type PurchaseOrder, type Site } from './api';
import ItemPicker from './ItemPicker';

type Props = { token: string; sites: Site[]; stockVersion: number; onLogout: () => void };

// Receiving: create a purchase order, then receive against it (part receipts allowed, no over-receipt)
export default function ReceivingPage({ token, sites, stockVersion, onLogout }: Props) {
  const [list, setList] = useState<PurchaseOrder[]>([]);
  const [poNumber, setPoNumber] = useState('');
  const [supplier, setSupplier] = useState('');
  const [siteId, setSiteId] = useState('');
  const [item, setItem] = useState<Item | null>(null);
  const [orderedQty, setOrderedQty] = useState('');
  const [receiving, setReceiving] = useState<string | null>(null); // PO line being received
  const [qty, setQty] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  const code = (id: string) => sites.find((s) => s.id === id)?.code ?? '?';

  function fail(err: Error) {
    if (err.message === 'LOGIN_EXPIRED') onLogout();
    else { setError(err.message); setMessage(''); }
  }

  useEffect(() => {
    getPurchaseOrders(token).then(setList).catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, stockVersion, reload]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!poNumber || !supplier || !siteId || !item || !Number(orderedQty)) { setError('Fill in all fields'); return; }
    try {
      await createPurchaseOrder(token, poNumber, siteId, supplier, item.id, Number(orderedQty));
      setMessage(`Purchase order ${poNumber} created`);
      setError('');
      setPoNumber(''); setSupplier(''); setItem(null); setOrderedQty('');
      setReload((n) => n + 1);
    } catch (err) { fail(err as Error); }
  }

  async function handleReceive(e: FormEvent) {
    e.preventDefault();
    if (!receiving || !Number(qty) || !batchNumber || !expiry) { setError('Fill in quantity, batch and expiry'); return; }
    try {
      await receiveStock(token, receiving, Number(qty), batchNumber, expiry);
      setMessage(`Received ${qty} units (batch ${batchNumber})`);
      setError('');
      setReceiving(null); setQty(''); setBatchNumber(''); setExpiry('');
      setReload((n) => n + 1);
    } catch (err) { fail(err as Error); }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Receiving</h2>
          <span className="muted">Receive stock against a purchase order. Part receipts are fine; more than ordered is refused.</span>
        </div>
      </div>

      <form className="card form-grid" onSubmit={handleCreate}>
        <label>PO number
          <input className="input" value={poNumber} onChange={(e) => setPoNumber(e.target.value)} placeholder="PO-1001" />
        </label>
        <label>Supplier
          <input className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Balaji Surgicals" />
        </label>
        <label>Deliver to
          <select className="select" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Choose site</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </select>
        </label>
        <label className="wide">Medicine
          <ItemPicker token={token} value={item} onChange={setItem} />
        </label>
        <label>Ordered (units)
          <input className="input" type="number" min="1" value={orderedQty} onChange={(e) => setOrderedQty(e.target.value)} />
        </label>
        <button className="btn" type="submit">Create purchase order</button>
      </form>

      {message && <div className="success">{message}</div>}
      {error && <div className="error">{error}</div>}

      {receiving && (
        <form className="card form-grid" onSubmit={handleReceive}>
          <label>Quantity received
            <input className="input" type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
          </label>
          <label>Batch number
            <input className="input" value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} />
          </label>
          <label>Expiry date
            <input className="input" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
          </label>
          <button className="btn" type="submit">Save receipt</button>
          <button className="btn btn-light" type="button" onClick={() => setReceiving(null)}>Cancel</button>
        </form>
      )}

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>PO</th><th>Supplier</th><th>Site</th><th>Medicine</th><th>Ordered</th><th>Received</th><th>Open</th><th></th></tr>
            </thead>
            <tbody>
              {list.flatMap((po) => po.lines.map((l) => (
                <tr key={l.id}>
                  <td className="code">{po.poNumber}</td>
                  <td>{po.supplierName}</td>
                  <td>{code(po.siteId)}</td>
                  <td>{l.itemName}</td>
                  <td>{l.orderedQty}</td>
                  <td>{l.receivedQty}</td>
                  <td><span className={l.openQty === 0 ? 'status received' : 'status draft'}>{l.openQty}</span></td>
                  <td>
                    {l.openQty > 0 && (
                      <button className="btn btn-small" onClick={() => { setReceiving(l.id); setQty(String(l.openQty)); }}>Receive</button>
                    )}
                  </td>
                </tr>
              )))}
            </tbody>
          </table>
          {list.length === 0 && <p className="empty">No purchase orders yet</p>}
        </div>
      </div>
    </>
  );
}
