import { Router } from 'express';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { requireAuth, type AuthUser } from './auth.js';

export const stockRouter = Router();
stockRouter.use(requireAuth);

const querySchema = z.object({ productId: z.string().min(1) });

// GET /api/v1/stock?productId=...
stockRouter.get('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'productId is required' });
    return;
  }

  // Only find the item if it belongs to the user's company
  const item = await prisma.item.findFirst({
    where: { id: parsed.data.productId, companyId: user.companyId },
  });
  if (!item) {
    res.status(404).json({ error: 'Item not found' });
    return;
  }

  // Stock = sum of movements, per site and batch
  const groups = await prisma.stockMovement.groupBy({
    by: ['siteId', 'batchId'],
    where: { companyId: user.companyId, batch: { itemId: item.id } },
    _sum: { quantity: true },
  });

  const batches = await prisma.batch.findMany({ where: { itemId: item.id } });
  const sites = await prisma.site.findMany({ where: { companyId: user.companyId } });

  const lines = groups.map((g) => {
    const b = batches.find((x) => x.id === g.batchId);
    const s = sites.find((x) => x.id === g.siteId);
    return {
      siteId: g.siteId,
      batchId: g.batchId,
      site: s?.code,
      batchNumber: b?.batchNumber,
      expiry: b?.expiry,
      quantity: g._sum.quantity ?? 0,
    };
  });

  // In transit = lines of DISPATCHED transfers (left the source, not yet received)
  const transit = await prisma.transferLine.aggregate({
    where: {
      batch: { itemId: item.id },
      transfer: { companyId: user.companyId, status: 'DISPATCHED' },
    },
    _sum: { quantity: true },
  });

  res.json({
    productId: item.id,
    itemName: item.name,
    total: lines.reduce((sum, l) => sum + l.quantity, 0),
    inTransit: transit._sum.quantity ?? 0,
    lines,
  });
});