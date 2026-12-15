import type { ReactNode } from 'react';
import type { Site } from './api';

type Props = {
  sites: Site[];
  siteId: string;
  onSiteChange: (siteId: string) => void;
  onLogout: () => void;
  live: boolean;
  notice: string;
  children: ReactNode;
};

// Menu items. Only Inventory is built now; the others come in later weeks.
const MENU = [
  { label: 'Dashboard', ready: false },
  { label: 'Inventory', ready: true },
  { label: 'Receiving', ready: false },
  { label: 'Transfers', ready: false },
  { label: 'Counts', ready: false },
  { label: 'Near expiry', ready: false },
];

export default function Layout({ sites, siteId, onSiteChange, onLogout, live, notice, children }: Props) {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">S</div>
          <strong>StockRoom</strong>
        </div>

        {MENU.map((m) => (
          <button
            key={m.label}
            className={m.label === 'Inventory' ? 'side-link active' : 'side-link'}
            disabled={!m.ready}
            title={m.ready ? undefined : 'Coming soon'}
          >
            {m.label}
          </button>
        ))}

        <button className="side-link side-bottom" onClick={onLogout}>
          Log out
        </button>
      </aside>

      <div>
        <header className="top">
          <span className="muted">Greenkettle Pharmacy Group</span>
          <div className="top-right">
            {notice && <span className="muted">{notice}</span>}
            <span className={live ? 'live-chip on' : 'live-chip'}>{live ? 'Live' : 'Offline'}</span>
            <select
              className="select"
              aria-label="Site"
              value={siteId}
              onChange={(e) => onSiteChange(e.target.value)}
            >
              <option value="">All sites</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
            <div className="avatar">MJ</div>
          </div>
        </header>

        <main className="content">{children}</main>
      </div>
    </div>
  );
}