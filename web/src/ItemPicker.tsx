import { useEffect, useState } from 'react';
import { searchItems, type Item } from './api';

type Props = { token: string; value: Item | null; onChange: (item: Item | null) => void };

// Type a few letters of a medicine, then pick it from the list
export default function ItemPicker({ token, value, onChange }: Props) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<Item[]>([]);

  // Search 300 ms after the last key press
  useEffect(() => {
    if (text.trim().length < 2) { setResults([]); return; }
    const timer = setTimeout(() => {
      searchItems(token, text.trim()).then(setResults).catch(() => setResults([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [text, token]);

  if (value) {
    return (
      <div className="picked">
        <strong>{value.name}</strong>
        <button type="button" className="link-btn" onClick={() => { onChange(null); setText(''); }}>Change</button>
      </div>
    );
  }
  return (
    <div className="picker">
      <input className="input" placeholder="Type medicine name…" value={text} onChange={(e) => setText(e.target.value)} />
      {results.length > 0 && (
        <div className="picker-list">
          {results.slice(0, 8).map((it) => (
            <button type="button" key={it.id} onClick={() => { onChange(it); setText(''); }}>{it.name}</button>
          ))}
        </div>
      )}
    </div>
  );
}
