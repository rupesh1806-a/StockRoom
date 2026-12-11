import { useEffect, useState, type FormEvent } from 'react';
import { login, searchItems, type Item } from './api';

function LoginPage({ onLogin }: { onLogin: (token: string) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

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
        <input id="password" className="input" type="password" autoComplete="current-password"
          value={password} onChange={(e) => setPassword(e.target.value)} />
        <button className="btn btn-full" type="submit" disabled={loading}>
          {loading ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </div>
  );
}

function ItemsPage({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    const timer = setTimeout(() => {
      searchItems(token, search)
        .then((data) => { setItems(data); setError(''); })
        .catch((err: Error) => {
          if (err.message === 'LOGIN_EXPIRED') onLogout();
          else setError(err.message);
        })
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [search, token, onLogout]);

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">S</div>
          <strong>StockRoom</strong>
        </div>
        <button className="btn btn-outline" onClick={onLogout}>Logout</button>
      </header>

      <main className="page">
        <div className="card">
          <div className="page-title">
            <h2>Items</h2>
            <span className="muted">{items.length} shown</span>
          </div>
          <input className="input" placeholder="Search by name, generic name or barcode"
            value={search} onChange={(e) => setSearch(e.target.value)} />

          {loading && <p className="muted">Loading…</p>}
          {error && <div className="error">{error}</div>}
          {!loading && !error && items.length === 0 && <p className="empty">No items found</p>}

          {items.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Code</th><th>Name</th><th>Generic</th>
                    <th>Strength</th><th>Packs</th><th>Schedule</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={it.id}>
                      <td className="code">{it.code}</td>
                      <td><strong>{it.name}</strong></td>
                      <td>{it.genericName ?? '-'}</td>
                      <td>{it.strength ?? '-'}</td>
                      <td>{it.variants.map((v) => <span className="pack" key={v.id}>{v.packName}</span>)}</td>
                      <td>{it.scheduleH && <span className="badge-h">Schedule H</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('token'));

  function handleLogin(t: string) {
    localStorage.setItem('token', t);
    setToken(t);
  }
  function handleLogout() {
    localStorage.removeItem('token');
    setToken(null);
  }

  return token ? <ItemsPage token={token} onLogout={handleLogout} /> : <LoginPage onLogin={handleLogin} />;
}