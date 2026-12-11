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
    <form onSubmit={handleSubmit} style={{ maxWidth: 320, margin: '80px auto' }}>
      <h1>StockRoom</h1>
      <p>Greenkettle Pharmacy Group</p>
      <input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)}
        style={{ display: 'block', width: '100%', marginBottom: 8, padding: 8 }} />
      <input placeholder="Password" type="password" value={password}
        onChange={(e) => setPassword(e.target.value)}
        style={{ display: 'block', width: '100%', marginBottom: 8, padding: 8 }} />
      {error && <p style={{ color: 'red' }}>{error}</p>}
      <button type="submit" disabled={loading}>{loading ? 'Logging in…' : 'Login'}</button>
    </form>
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
    <div style={{ padding: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <h2>Items</h2>
        <button onClick={onLogout}>Logout</button>
      </div>
      <input placeholder="Search by name, generic name or barcode" value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ width: '100%', padding: 8, marginBottom: 12 }} />
      {loading && <p>Loading…</p>}
      {error && <p style={{ color: 'red' }}>{error}</p>}
      {!loading && !error && items.length === 0 && <p>No items found</p>}
      {items.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr><th align="left">Code</th><th align="left">Name</th><th align="left">Generic</th>
              <th align="left">Strength</th><th align="left">Packs</th><th align="left">Schedule H</th></tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id}>
                <td>{it.code}</td>
                <td>{it.name}</td>
                <td>{it.genericName ?? '-'}</td>
                <td>{it.strength ?? '-'}</td>
                <td>{it.variants.map((v) => v.packName).join(', ')}</td>
                <td>{it.scheduleH ? <b style={{ color: 'red' }}>H</b> : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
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