import type { ReactNode } from 'react';
import type { Site } from './api';

type Props = {
  sites: Site[];
  siteId: string;
  onSiteChange: (siteId: string) => void;
  onLogout: () => void;
  live: boolean;
  notice: string;
  page: string;
  onPageChange: (page: string) => void;
  children: ReactNode;
};

// Menu items: one page each
export const MENU = ['Dashboard', 'Inventory', 'Receiving', 'Issue', 'Transfers', 'Counts', 'Near expiry', 'Recalls'];

export default function Layout({ sites, siteId, onSiteChange, onLogout, live, notice, page, onPageChange, children }: Props) {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">S</div>
          <strong>StockRoom</strong>
        </div>

        {MENU.map((m) => (
          <button key={m} className={m === page ? 'side-link active' : 'side-link'} onClick={() => onPageChange(m)}>
            {m}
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