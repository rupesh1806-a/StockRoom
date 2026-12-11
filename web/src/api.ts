const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';

export type Variant = { id: string; packName: string; unitsPerPack: number; barcode: string | null };
export type Item = {
  id: string;
  code: string;
  name: string;
  genericName: string | null;
  strength: string | null;
  scheduleH: boolean;
  isDiscontinued: boolean;
  variants: Variant[];
};

export async function login(email: string, password: string): Promise<string> {
  const res = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Login failed');
  return data.token;
}

export async function searchItems(token: string, search: string): Promise<Item[]> {
  const res = await fetch(`${API_URL}/api/v1/products?search=${encodeURIComponent(search)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new Error('LOGIN_EXPIRED');
  if (!res.ok) throw new Error('Could not load items');
  return res.json();
}