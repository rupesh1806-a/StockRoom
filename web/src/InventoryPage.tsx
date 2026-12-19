import { useEffect, useState } from 'react';
import { getInventory, setMinStock, type InventoryQuery, type InventoryResult, type InventoryRow } from './api';
import BatchesPanel from './BatchesPanel';

type Props = { token: string; siteId: string; stockVersion: number; onLogout: () => void };
type Filter = InventoryQuery['filter'];

const TABS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'out', label: 'Out of stock' },
  { value: 'low', label: 'Low stock' },
  { value: 'expiring', label: 'Expiring ≤ 60 days' },
];

// "2027-03-31T00:00:00.000Z" -> "31 Mar 2027"
function formatDate(iso: string | null) {
  if (!iso) return '-';
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function InventoryPage({ token, siteId, stockVersion, onLogout }: Props) {
  const [searchText, setSearchText] = useState(''); // what the user is typing
  const [search, setSearch] = useState(''); // what we send (after a short pause)
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<InventoryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openItem, setOpenItem] = useState<{ id: string; name: string } | null>(null); // which medicine's batches are open
  const [reload, setReload] = useState(0); // +1 = load the page again (after saving a minimum)

  // Wait 300 ms after the last key press, then search (so we don't call the API on every letter)
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchText);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  // Load one page whenever search, filter, page or site changes
  useEffect(() => {
    let ignore = false; // if a newer request starts, ignore this old answer
    setLoading(true);
    getInventory(token, { search, siteId, filter, page })
      .then((result) => {
        if (!ignore) { setData(result); setError(''); }
      })
      .catch((err: Error) => {
        if (err.message === 'LOGIN_EXPIRED') onLogout();
        else if (!ignore) setError(err.message);
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => { ignore = true; };
  }, [token, search, siteId, filter, page, stockVersion, reload, onLogout]);

  // Ask for a new minimum stock and save it. Empty = clear it.
  async function editMin(r: InventoryRow) {
    const answer = window.prompt(`Minimum stock for ${r.name} (empty = no minimum)`, r.minStock?.toString() ?? '');
    if (answer === null) return; // Cancel pressed
    const value = answer.trim() === '' ? null : Number(answer);
    if (value !== null && (!Number.isInteger(value) || value < 0)) {
      alert('Please enter a whole number, 0 or more');
      return;
    }
    try {
      await setMinStock(token, r.id, value);
      setReload((n) => n + 1);
    } catch (err) {
      if ((err as Error).message === 'LOGIN_EXPIRED') onLogout();
      else alert((err as Error).message);
    }
  }

  const s = data?.summary;
  const first = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const last = data ? Math.min(data.page * data.pageSize, data.total) : 0;
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Inventory</h2>
          <span className="muted">Stock of every medicine, live from the ledger</span>
        </div>
      </div>

      <div className="stats">
        <div className="stat">
          <div className="stat-label">Medicines</div>
          <div className="stat-value">{s?.medicines ?? '-'}</div>
        </div>
        <div className="stat bad">
          <div className="stat-label">Out of stock</div>
          <div className="stat-value">{s?.outOfStock ?? '-'}</div>
        </div>
        <div className="stat warn">
          <div className="stat-label">Low stock</div>
          <div className="stat-value">{s?.lowStock ?? '-'}</div>
        </div>
        <div className="stat warn">
          <div className="stat-label">Expiring ≤ 60 days</div>
          <div className="stat-value">{s?.expiringSoon ?? '-'}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Units in transit</div>
          <div className="stat-value">{s ? s.inTransit.toLocaleString('en-IN') : '-'}</div>
        </div>
      </div>

      <div className="card">
        <div className="filters">
          <input
            className="input"
            placeholder="Search by medicine name, generic name or code"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          <div className="tabs">
            {TABS.map((t) => (
              <button
                key={t.value}
                className={filter === t.value ? 'tab active' : 'tab'}
                onClick={() => { setFilter(t.value); setPage(1); }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {error && <div className="error">{error}</div>}
        {loading && !data && <p className="muted">Loading…</p>}
        {data && data.rows.length === 0 && <p className="empty">No medicines found</p>}

        {data && data.rows.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th>Code</th>
                  <th>Total stock</th>
                  <th>Min</th>
                  <th>In transit</th>
                  <th>Nearest expiry</th>
                  <th>Schedule</th>
                  <th></th>
                </tr>
              </thead>
              <tbody style={{ opacity: loading ? 0.5 : 1 }}>
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.name}</strong>
                      <div>{r.packs.map((p) => <span className="pack" key={p}>{p}</span>)}</div>
                    </td>
                    <td className="code">{r.code}</td>
                    <td>
                      <span className={r.stock <= 0 ? 'qty zero' : r.lowStock ? 'qty low' : 'qty'}>
                        {r.stock.toLocaleString('en-IN')}
                      </span>
                    </td>
                    <td>
                      <button className="link-btn" onClick={() => editMin(r)}>
                        {r.minStock !== null ? r.minStock.toLocaleString('en-IN') : 'Set'}
                      </button>
                    </td>
                    <td>{r.inTransit > 0 ? r.inTransit.toLocaleString('en-IN') : '-'}</td>
                    <td className={r.expiringSoon ? 'exp-soon' : undefined}>{formatDate(r.nearestExpiry)}</td>
                    <td>{r.scheduleH && <span className="badge-h">Sch H</span>}</td>
                    <td>
                      <button className="link-btn" onClick={() => setOpenItem({ id: r.id, name: r.name })}>
                        View batches
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && data.total > 0 && (
          <div className="pager">
            <span className="muted">Showing {first}–{last} of {data.total}</span>
            <div className="pager-buttons">
              <button className="btn btn-light" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                ← Previous
              </button>
              <button className="btn btn-light" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
                Next →
              </button>
            </div>
          </div>
        )}
      </div>

      {openItem && (
        <BatchesPanel token={token} item={openItem} onClose={() => setOpenItem(null)} onLogout={onLogout} />
      )}
    </>
  );
}