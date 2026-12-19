import { Router } from 'express';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { requireAuth, type AuthUser } from './auth.js';
import { buildReturnList, NEAR_EXPIRY_DAYS } from './returns.js';
export const inventoryRouter = Router();
inventoryRouter.use(requireAuth);


const querySchema = z.object({
  search: z.string().trim().optional(),
  siteId: z.string().optional(),
  filter: z.enum(['all', 'out', 'low', 'expiring']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

// GET /api/v1/inventory?search=&siteId=&filter=all|out|low|expiring&page=1&pageSize=50
// One row per medicine: total stock, stock in transit and the nearest expiry
inventoryRouter.get('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid filters' });
    return;
  }
  const { search, siteId, filter, page, pageSize } = parsed.data;
  const companyId = user.companyId;

  // A site filter must be one of the user's own company's sites
  if (siteId) {
    const site = await prisma.site.findFirst({ where: { id: siteId, companyId } });
    if (!site) {
      res.status(404).json({ error: 'Site not found' });
      return;
    }
  }

  // 1. All medicines of this company (matching the search)
  const items = await prisma.item.findMany({
    where: {
      companyId,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { genericName: { contains: search, mode: 'insensitive' } },
              { code: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    select: {
      id: true, code: true, name: true, genericName: true, scheduleH: true, minStock: true,
      variants: { select: { packName: true } },
    },
    orderBy: { name: 'asc' },
  });

  // 2. Stock per batch = sum of its movements (at one site, or all sites)
  const stockByBatch = await prisma.stockMovement.groupBy({
    by: ['batchId'],
    where: { companyId, ...(siteId ? { siteId } : {}) },
    _sum: { quantity: true },
  });

  // 3. Stock in transit per batch = lines of DISPATCHED transfers
  const transitByBatch = await prisma.transferLine.groupBy({
    by: ['batchId'],
    where: { transfer: { companyId, status: 'DISPATCHED', ...(siteId ? { toSiteId: siteId } : {}) } },
    _sum: { quantity: true },
  });

  // 4. Every batch: which medicine it belongs to, and its expiry
  const batches = await prisma.batch.findMany({
    where: { item: { companyId } },
    select: { id: true, itemId: true, expiry: true },
  });

  // 5. Add the batch numbers up per medicine
  const stockOf = new Map(stockByBatch.map((s) => [s.batchId, s._sum.quantity ?? 0]));
  const transitOf = new Map(transitByBatch.map((t) => [t.batchId, t._sum.quantity ?? 0]));
  const perItem = new Map<string, { stock: number; inTransit: number; nearestExpiry: Date | null }>();
  for (const b of batches) {
    const row = perItem.get(b.itemId) ?? { stock: 0, inTransit: 0, nearestExpiry: null };
    const qty = stockOf.get(b.id) ?? 0;
    row.stock += qty;
    row.inTransit += transitOf.get(b.id) ?? 0;
    // Nearest expiry only counts batches that still have stock
    if (qty > 0 && (!row.nearestExpiry || b.expiry < row.nearestExpiry)) row.nearestExpiry = b.expiry;
    perItem.set(b.itemId, row);
  }

  const soon = new Date(Date.now() + NEAR_EXPIRY_DAYS * 24 * 60 * 60 * 1000);
  const rows = items.map((it) => {
    const s = perItem.get(it.id) ?? { stock: 0, inTransit: 0, nearestExpiry: null };
    return {
      id: it.id,
      code: it.code,
      name: it.name,
      genericName: it.genericName,
      packs: it.variants.map((v) => v.packName),
      scheduleH: it.scheduleH,
      stock: s.stock,
      minStock: it.minStock,
      // Low stock = some stock left, but less than the minimum the user set
      lowStock: it.minStock !== null && s.stock > 0 && s.stock < it.minStock,
      inTransit: s.inTransit,
      nearestExpiry: s.nearestExpiry,
      expiringSoon: s.nearestExpiry !== null && s.nearestExpiry <= soon,
    };
  });

  // 6. Cards at the top count all medicines, not only this page
  const summary = {
    medicines: rows.length,
    outOfStock: rows.filter((r) => r.stock <= 0).length,
    lowStock: rows.filter((r) => r.lowStock).length,
    expiringSoon: rows.filter((r) => r.expiringSoon).length,
    inTransit: rows.reduce((sum, r) => sum + r.inTransit, 0),
  };

  // 7. Filter, then cut out one page
  const filtered = rows.filter((r) =>
    filter === 'out' ? r.stock <= 0
      : filter === 'low' ? r.lowStock
      : filter === 'expiring' ? r.expiringSoon
      : true,
  );
  const start = (page - 1) * pageSize;

  res.json({
    summary,
    total: filtered.length,
    page,
    pageSize,
    rows: filtered.slice(start, start + pageSize),
  });
});

// GET /api/v1/inventory/near-expiry?siteId=  → the return-to-supplier list for today (client rule, BRD rule 8)
inventoryRouter.get('/near-expiry', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const siteId = typeof req.query.siteId === 'string' && req.query.siteId ? req.query.siteId : undefined;
  res.json(await buildReturnList(user.companyId, new Date(), siteId));
});

// GET /api/v1/inventory/sites → the site picker on the screen
inventoryRouter.get('/sites', async (_req, res) => {
  const user = res.locals.user as AuthUser;
  const sites = await prisma.site.findMany({
    where: { companyId: user.companyId },
    select: { id: true, code: true, name: true, type: true },
    orderBy: { code: 'asc' },
  });
  res.json(sites);
});