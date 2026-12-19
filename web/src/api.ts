export const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';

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

// ---------- Inventory screen ----------
export type InventoryRow = {
  id: string;
  code: string;
  name: string;
  genericName: string | null;
  packs: string[];
  scheduleH: boolean;
  stock: number;
  minStock: number | null;
  lowStock: boolean;
  inTransit: number;
  nearestExpiry: string | null;
  expiringSoon: boolean;
};

export type InventoryResult = {
  summary: { medicines: number; outOfStock: number; lowStock: number; expiringSoon: number; inTransit: number };
  total: number;
  page: number;
  pageSize: number;
  rows: InventoryRow[];
};

export type Site = { id: string; code: string; name: string; type: string };

export type StockLine = { site: string; batchNumber: string; expiry: string; quantity: number };
export type StockResult = { itemName: string; total: number; inTransit: number; lines: StockLine[] };

export type InventoryQuery = {
  search: string;
  siteId: string;
  filter: 'all' | 'out' | 'low' | 'expiring';
  page: number;
};

// One helper for every GET call: adds the token, handles 401 and errors
async function getJson<T>(token: string, path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new Error('LOGIN_EXPIRED');
  if (!res.ok) throw new Error('Could not load data');
  return res.json();
}

export function getInventory(token: string, q: InventoryQuery): Promise<InventoryResult> {
  const params = new URLSearchParams({ filter: q.filter, page: String(q.page), pageSize: '25' });
  if (q.search) params.set('search', q.search);
  if (q.siteId) params.set('siteId', q.siteId);
  return getJson(token, `/api/v1/inventory?${params}`);
}

export function getSites(token: string): Promise<Site[]> {
  return getJson(token, '/api/v1/inventory/sites');
}

export function getStock(token: string, productId: string): Promise<StockResult> {
  return getJson(token, `/api/v1/stock?productId=${encodeURIComponent(productId)}`);
}

// Set (or clear with null) the minimum stock of one medicine
export async function setMinStock(token: string, itemId: string, minStock: number | null): Promise<void> {
  const res = await fetch(`${API_URL}/api/v1/products/${itemId}/min-stock`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ minStock }),
  });
  if (res.status === 401) throw new Error('LOGIN_EXPIRED');
  if (res.status === 403) throw new Error('You are not allowed to change the minimum stock');
  if (!res.ok) throw new Error('Could not save the minimum stock');
}