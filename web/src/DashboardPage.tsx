import { useEffect, useState } from 'react';
import { getCounts, getInventory, getNearExpiry, getTransfers, type InventoryResult } from './api';

type Props = {
  token: string; siteId: string; stockVersion: number; onLogout: () => void;
  onOpen: (page: string) => void;
};

// One look at the whole group: stock, transfers on the van, counts waiting, near expiry
export default function DashboardPage({ token, siteId, stockVersion, onLogout, onOpen }: Props) {
  const [inv, setInv] = useState<InventoryResult | null>(null);
  const [onVan, setOnVan] = useState(0);
  const [pendingCounts, setPendingCounts] = useState(0);
  const [nearExpiry, setNearExpiry] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      getInventory(token, { search: '', siteId, filter: 'all', page: 1 }),
      getTransfers(token),
      getCounts(token),
      getNearExpiry(token, siteId),
    ])
      .then(([i, t, c, n]) => {
        setInv(i);
        setOnVan(t.filter((x) => x.status === 'DISPATCHED').length);
        setPendingCounts(c.filter((x) => x.status === 'PENDING').length);
        setNearExpiry(n.total);
        setError('');
      })
      .catch((err: Error) => (err.message === 'LOGIN_EXPIRED' ? onLogout() : setError(err.message)));
  }, [token, siteId, stockVersion, onLogout]);

  const s = inv?.summary;
  const cards = [
    { label: 'Medicines', value: s?.medicines, page: 'Inventory', tone: '' },
    { label: 'Out of stock', value: s?.outOfStock, page: 'Inventory', tone: 'bad' },
    { label: 'Low stock', value: s?.lowStock, page: 'Inventory', tone: 'warn' },
    { label: 'Near-expiry batches', value: nearExpiry, page: 'Near expiry', tone: 'warn' },
    { label: 'Transfers on the van', value: onVan, page: 'Transfers', tone: '' },
    { label: 'Counts waiting approval', value: pendingCounts, page: 'Counts', tone: pendingCounts ? 'warn' : '' },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Dashboard</h2>
          <span className="muted">Today across the group. Click a card to open it.</span>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="stats stats-3">
        {cards.map((c) => (
          <button key={c.label} className={`stat stat-link ${c.tone}`} onClick={() => onOpen(c.page)}>
            <div className="stat-label">{c.label}</div>
            <div className="stat-value">{c.value ?? '-'}</div>
          </button>
        ))}
      </div>
    </>
  );
}
