import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getSites, login, type Site } from './api';
import Layout from './Layout';
import InventoryPage from './InventoryPage';
import DashboardPage from './DashboardPage';
import ReceivingPage from './ReceivingPage';
import TransfersPage from './TransfersPage';
import CountsPage from './CountsPage';
import IssuePage from './IssuePage';
import NearExpiryPage from './NearExpiryPage';
import RecallsPage from './RecallsPage';
import { connectLive } from './live';
import { roleFromToken } from './roles';

function LoginPage({ onLogin }: { onLogin: (token: string) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!email || !password) {
      setError('Please enter email and password');
      return;
    }
    setLoading(true);
    setError('');
    try {
      onLogin(await login(email, password));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="brand">
          <div className="brand-logo">S</div>
          <h1>StockRoom</h1>
        </div>
        <p className="subtitle">Greenkettle Pharmacy Group · Inventory</p>
        {error && <div className="error">{error}</div>}
        <label htmlFor="email">Email</label>
        <input id="email" className="input" type="email" autoComplete="username"
          placeholder="you@greenkettle.test" value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="password">Password</label>
        <div className="password-wrap">
          <input id="password" className="input" type={showPassword ? 'text' : 'password'}
            autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="button" className="eye-btn" onClick={() => setShowPassword(!showPassword)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
              <circle cx="12" cy="12" r="3" />
              {showPassword && <line x1="3" y1="3" x2="21" y2="21" />}
            </svg>
          </button>
        </div>
        <button className="btn btn-full" type="submit" disabled={loading}>
          {loading ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </div>
  );
}

function MainApp({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [sites, setSites] = useState<Site[]>([]);
  const [siteId, setSiteId] = useState(''); // '' = all sites
  const [live, setLive] = useState(false); // is the live connection open?
  const [notice, setNotice] = useState(''); // last message from the server
  const [stockVersion, setStockVersion] = useState(0); // goes up by 1 each time stock changes
  const [page, setPage] = useState('Dashboard'); // which menu page is open
  const role = roleFromToken(token); // used only to hide buttons this person cannot use

  // Load the site list once, for the Site picker
  useEffect(() => {
    getSites(token)
      .then(setSites)
      .catch((err: Error) => {
        if (err.message === 'LOGIN_EXPIRED') onLogout();
      });
  }, [token, onLogout]);

  // Live updates: connect once after login, disconnect on logout
  useEffect(() => {
    const socket = connectLive(token);
    socket.on('connect', () => setLive(true));
    socket.on('disconnect', () => setLive(false));
    socket.on('test', (msg: { message: string }) => setNotice(msg.message));
    socket.on('stock:changed', () => {
      setStockVersion((v) => v + 1); // the inventory page reloads when this number changes
      setNotice('Stock updated just now');
    });
    return () => { socket.disconnect(); };
  }, [token]);

  return (
    <Layout
      sites={sites} siteId={siteId} onSiteChange={setSiteId} onLogout={onLogout}
      live={live} notice={notice} page={page} onPageChange={setPage}
    >
      {page === 'Dashboard' && (
        <DashboardPage token={token} siteId={siteId} stockVersion={stockVersion} onLogout={onLogout} onOpen={setPage} />
      )}
      {/* key={siteId}: a new site starts the page fresh from page 1 */}
      {page === 'Inventory' && (
        <InventoryPage key={siteId} token={token} siteId={siteId} stockVersion={stockVersion} onLogout={onLogout} />
      )}
      {page === 'Receiving' && <ReceivingPage token={token} sites={sites} stockVersion={stockVersion} onLogout={onLogout} />}
      {page === 'Issue' && <IssuePage token={token} role={role} sites={sites} stockVersion={stockVersion} onLogout={onLogout} />}
      {page === 'Transfers' && <TransfersPage token={token} role={role} sites={sites} stockVersion={stockVersion} onLogout={onLogout} />}
      {page === 'Counts' && <CountsPage token={token} role={role} sites={sites} stockVersion={stockVersion} onLogout={onLogout} />}
      {page === 'Recalls' && <RecallsPage token={token} role={role} sites={sites} stockVersion={stockVersion} onLogout={onLogout} />}
      {page === 'Near expiry' && (
        <NearExpiryPage token={token} siteId={siteId} stockVersion={stockVersion} onLogout={onLogout} />
      )}
    </Layout>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('token'));

  function handleLogin(t: string) {
    localStorage.setItem('token', t);
    setToken(t);
  }
  // useCallback keeps the same function between renders, so pages don't reload by mistake
  const handleLogout = useCallback(() => {
    localStorage.removeItem('token');
    setToken(null);
  }, []);

  if (!token) return <LoginPage onLogin={handleLogin} />;
  return <MainApp token={token} onLogout={handleLogout} />;
}