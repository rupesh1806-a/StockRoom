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

export type StockLine = { siteId: string; batchId: string; site: string; batchNumber: string; expiry: string; quantity: number };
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
// One helper for every POST call: sends JSON, handles 401 and shows the API's own error message
async function postJson<T>(token: string, path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new Error('LOGIN_EXPIRED');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'Something went wrong');
  return data as T;
}

// ---------- Near expiry ----------
export type NearExpiryRow = {
  site: string; itemName: string; itemCode: string; batchNumber: string;
  expiry: string; expired: boolean; supplierName: string | null; quantity: number;
};
export function getNearExpiry(token: string, siteId: string): Promise<{ days: number; total: number; rows: NearExpiryRow[] }> {
  return getJson(token, `/api/v1/inventory/near-expiry${siteId ? `?siteId=${siteId}` : ''}`);
}

// ---------- Transfers ----------
export type Transfer = {
  id: string; fromSiteId: string; toSiteId: string; status: 'DRAFT' | 'DISPATCHED' | 'RECEIVED' | 'RETURNED';
  createdAt: string; inTransit: number; recallReturn?: boolean;
  createdBy?: string | null; dispatchedBy?: string | null; receivedBy?: string | null; returnedBy?: string | null;
  lines: { id: string; batchId: string; quantity: number; name?: string }[];
};
export function getTransfers(token: string): Promise<Transfer[]> {
  return getJson(token, '/api/v1/transfers');
}
export function createTransfer(token: string, fromSiteId: string, toSiteId: string, itemId: string, quantity: number) {
  return postJson<Transfer>(token, '/api/v1/transfers', { fromSiteId, toSiteId, lines: [{ itemId, quantity }] });
}
// Recalled stock from a store to the warehouse (Admin, Warehouse Manager, Pharmacist only)
export function sendRecalledToWarehouse(token: string, fromSiteId: string, toSiteId: string, batchId: string, quantity: number) {
  return postJson<Transfer>(token, '/api/v1/transfers', { fromSiteId, toSiteId, recallReturn: true, lines: [{ batchId, quantity }] });
}
export function transferStep(token: string, id: string, step: 'dispatch' | 'receive' | 'return') {
  return postJson<Transfer>(token, `/api/v1/transfers/${id}/${step}`, {});
}

// ---------- Receiving ----------
export type PurchaseOrder = {
  id: string; poNumber: string; supplierName: string; siteId: string;
  lines: { id: string; itemId: string; itemName: string; orderedQty: number; receivedQty: number; openQty: number }[];
};
export function getPurchaseOrders(token: string): Promise<PurchaseOrder[]> {
  return getJson(token, '/api/v1/purchase-orders');
}
export function createPurchaseOrder(
  token: string, poNumber: string, siteId: string, supplierName: string, itemId: string, orderedQty: number,
) {
  return postJson<PurchaseOrder>(token, '/api/v1/purchase-orders', {
    poNumber, siteId, supplierName, lines: [{ itemId, orderedQty }],
  });
}
export function receiveStock(token: string, poLineId: string, quantity: number, batchNumber: string, expiry: string) {
  return postJson(token, '/api/v1/receipts', { poLineId, quantity, batchNumber, expiry });
}

// ---------- Counts ----------
export type Count = {
  id: string; siteId: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; reason: string | null;
  createdAt: string; needsSeniorApproval: boolean;
  lines: { id: string; itemName: string; batchNumber: string; countedQty: number; expectedQty?: number; difference?: number }[];
};
export function getCounts(token: string): Promise<Count[]> {
  return getJson(token, '/api/v1/counts');
}
export function createCount(token: string, siteId: string, lines: { batchId: string; countedQty: number }[]) {
  return postJson<Count>(token, '/api/v1/counts', { siteId, lines });
}
export function decideCount(token: string, id: string, action: 'approve' | 'reject', reason: string) {
  return postJson<Count>(token, `/api/v1/counts/${id}/${action}`, { reason });
}

// ---------- Issues (counter) ----------
export type Issue = {
  id: string; siteId: string; site: string; itemId: string; itemName: string; scheduleH: boolean;
  quantity: number; issuedBy: string; issuedByRole: string; createdAt: string;
  prescriberName: string | null; prescriberRegNo: string | null; prescriptionDate: string | null;
  patientName: string | null; patientAddress: string | null; patientMissing: boolean;
  lines: { batchId: string; batchNumber: string; expiry: string; quantity: number }[];
};
export type Prescription = {
  prescriberName: string; prescriberRegNo: string; prescriptionDate: string; patientName: string; patientAddress: string;
};
export function getIssues(token: string, scheduleHOnly: boolean, from: string, to: string, missingPatient = false): Promise<Issue[]> {
  const q = new URLSearchParams({ ...(scheduleHOnly ? { scheduleH: 'true' } : {}), ...(missingPatient ? { missingPatient: 'true' } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  return getJson(token, `/api/v1/issues?${q}`);
}
export function createIssue(token: string, siteId: string, itemId: string, quantity: number, prescription?: Prescription) {
  return postJson<Issue>(token, '/api/v1/issues', { siteId, itemId, quantity, ...(prescription ?? {}) });
}

// ---------- Return-to-supplier list for a chosen date ----------
export type ReturnList = {
  date: string; days: number; total: number;
  suppliers: { supplierName: string; batches: number; units: number }[];
  rows: (NearExpiryRow & { costPerPack: number | null })[];
};
export function getReturns(token: string, date: string, siteId: string): Promise<ReturnList> {
  const q = new URLSearchParams({ date, ...(siteId ? { siteId } : {}) });
  return getJson(token, `/api/v1/reports/returns?${q}`);
}

// ---------- Recalls ----------
export type Recall = {
  batchId: string; batchNumber: string; itemName: string; expiry: string; recalledAt: string; reason: string;
  atSites: { siteId: string; site: string; quantity: number }[];
  inTransit: { from: string; to: string; quantity: number }[];
  total: number;
  customerIssues: {
    issueId: string; site: string; date: string; quantity: number; issuedBy: string;
    patientName: string | null; patientAddress: string | null; prescriberName: string | null; prescriberRegNo: string | null;
    patientMissing: boolean;
  }[];
  blockedAttempts: { action: string; site: string; quantity: number; staff: string; role: string; date: string }[];
};
export function getRecalls(token: string): Promise<Recall[]> {
  return getJson(token, '/api/v1/recalls');
}
export function createRecall(token: string, batchNumber: string, reason: string, itemId?: string) {
  return postJson<Recall>(token, '/api/v1/recalls', { batchNumber, reason, ...(itemId ? { itemId } : {}) });
}
