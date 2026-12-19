import { Router } from 'express';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { requireAuth, type AuthUser } from './auth.js';
import { emitToCompany } from './realtime.js';

export const countsRouter = Router();
countsRouter.use(requireAuth);

// Who can do what (BRD section 6)
const CAN_COUNT = ['ADMIN', 'WAREHOUSE_MANAGER', 'PHARMACIST', 'STORE_MANAGER', 'STORE_STAFF'];
const CAN_APPROVE = ['ADMIN', 'WAREHOUSE_MANAGER', 'STORE_MANAGER'];
const CAN_APPROVE_LARGE = ['ADMIN', 'WAREHOUSE_MANAGER'];

// BRD rule 6: a "small" difference is up to 1 unit or 0.5% of the expected quantity, whichever is more
export function isSmallDifference(expected: number, difference: number) {
  return Math.abs(difference) <= Math.max(1, expected * 0.005);
}

const createSchema = z.object({
  siteId: z.string().min(1),
  lines: z
    .array(z.object({ batchId: z.string().min(1), countedQty: z.number().int().min(0) }))
    .min(1),
});

const decideSchema = z.object({ reason: z.string().trim().min(3) });

// Thrown inside a transaction to cancel it
class StepError extends Error {}
class NegativeError extends Error {}

// What we send back. The person counting never sees the system figure (R24).
function toView(
  count: {
    id: string; siteId: string; status: string; reason: string | null; createdAt: Date; decidedAt: Date | null;
    lines: { id: string; batchId: string; countedQty: number; expectedQty: number; difference: number;
      batch: { batchNumber: string; expiry: Date; item: { name: string } } }[];
  },
  user: AuthUser,
) {
  const showSystem = CAN_APPROVE.includes(user.role);
  return {
    id: count.id,
    siteId: count.siteId,
    status: count.status,
    reason: count.reason,
    createdAt: count.createdAt,
    decidedAt: count.decidedAt,
    needsSeniorApproval: count.lines.some((l) => !isSmallDifference(l.expectedQty, l.difference)),
    lines: count.lines.map((l) => ({
      id: l.id,
      batchId: l.batchId,
      itemName: l.batch.item.name,
      batchNumber: l.batch.batchNumber,
      expiry: l.batch.expiry,
      countedQty: l.countedQty,
      ...(showSystem ? { expectedQty: l.expectedQty, difference: l.difference } : {}),
    })),
  };
}

const withLines = {
  lines: { include: { batch: { select: { batchNumber: true, expiry: true, item: { select: { name: true } } } } } },
} as const;

function findCount(id: string, companyId: string) {
  return prisma.stockCount.findFirst({ where: { id, companyId }, include: withLines });
}

// POST /api/v1/counts  → save what was found on the shelf
countsRouter.post('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  if (!CAN_COUNT.includes(user.role)) {
    res.status(403).json({ error: 'You are not allowed to count stock' });
    return;
  }
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'siteId and lines (batchId, countedQty 0 or more) are required' });
    return;
  }
  const { siteId, lines } = parsed.data;

  // The site and every batch must belong to the user's company
  const site = await prisma.site.findFirst({ where: { id: siteId, companyId: user.companyId } });
  const batchIds = [...new Set(lines.map((l) => l.batchId))];
  const batchCount = await prisma.batch.count({ where: { id: { in: batchIds }, item: { companyId: user.companyId } } });
  if (!site || batchCount !== batchIds.length) {
    res.status(404).json({ error: 'Site or batch not found' });
    return;
  }
  if (batchIds.length !== lines.length) {
    res.status(400).json({ error: 'Each batch can be on the count only once' });
    return;
  }

  // System figure for each batch at this site right now = sum of its movements
  const stock = await prisma.stockMovement.groupBy({
    by: ['batchId'],
    where: { companyId: user.companyId, siteId, batchId: { in: batchIds } },
    _sum: { quantity: true },
  });
  const expectedOf = new Map(stock.map((s) => [s.batchId, s._sum.quantity ?? 0]));

  const countLines = lines.map((l) => {
    const expectedQty = expectedOf.get(l.batchId) ?? 0;
    return { batchId: l.batchId, countedQty: l.countedQty, expectedQty, difference: l.countedQty - expectedQty };
  });

  // No difference at all = nothing to approve
  const allMatch = countLines.every((l) => l.difference === 0);
  const count = await prisma.stockCount.create({
    data: {
      companyId: user.companyId,
      siteId,
      countedById: user.staffId,
      status: allMatch ? 'APPROVED' : 'PENDING',
      ...(allMatch ? { decidedAt: new Date(), reason: 'No difference' } : {}),
      lines: { create: countLines },
    },
    include: withLines,
  });
  res.status(201).json(toView(count, user));
});

// GET /api/v1/counts?status=PENDING  → list of counts (newest first)
countsRouter.get('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const status = z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional().safeParse(req.query.status);
  const counts = await prisma.stockCount.findMany({
    where: { companyId: user.companyId, ...(status.success && status.data ? { status: status.data } : {}) },
    include: withLines,
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.json(counts.map((c) => toView(c, user)));
});

// GET /api/v1/counts/:id
countsRouter.get('/:id', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const count = await findCount(req.params.id, user.companyId);
  if (!count) {
    res.status(404).json({ error: 'Count not found' });
    return;
  }
  res.json(toView(count, user));
});

// POST /api/v1/counts/:id/approve  { reason }  → differences become ADJUSTMENT movements (R25)
countsRouter.post('/:id/approve', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const parsed = decideSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'A reason is required' });
    return;
  }
  const count = await findCount(req.params.id, user.companyId);
  if (!count) {
    res.status(404).json({ error: 'Count not found' });
    return;
  }
  if (!CAN_APPROVE.includes(user.role)) {
    res.status(403).json({ error: 'You are not allowed to approve counts' });
    return;
  }
  // BRD rule 6: a large difference needs the warehouse manager or an admin
  const large = count.lines.some((l) => !isSmallDifference(l.expectedQty, l.difference));
  if (large && !CAN_APPROVE_LARGE.includes(user.role)) {
    res.status(403).json({ error: 'This difference is too large for a store manager to approve' });
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Only a PENDING count can be approved, and only once
      const changed = await tx.stockCount.updateMany({
        where: { id: count.id, status: 'PENDING' },
        data: { status: 'APPROVED', decidedById: user.staffId, decidedAt: new Date(), reason: parsed.data.reason },
      });
      if (changed.count === 0) throw new StepError();

      // R11: an adjustment may not take stock below zero (sales may have happened since the count)
      for (const l of count.lines.filter((x) => x.difference < 0)) {
        const now = await tx.stockMovement.aggregate({
          where: { companyId: user.companyId, siteId: count.siteId, batchId: l.batchId },
          _sum: { quantity: true },
        });
        if ((now._sum.quantity ?? 0) + l.difference < 0) throw new NegativeError();
      }

      // Ledger: one ADJUSTMENT movement per line with a difference
      await tx.stockMovement.createMany({
        data: count.lines
          .filter((l) => l.difference !== 0)
          .map((l) => ({
            companyId: user.companyId,
            siteId: count.siteId,
            batchId: l.batchId,
            type: 'ADJUSTMENT' as const,
            quantity: l.difference,
            actorId: user.staffId,
            reason: `Count ${count.id}: ${parsed.data.reason}`,
          })),
      });
    });
  } catch (e) {
    if (e instanceof StepError) {
      const now = await prisma.stockCount.findUnique({ where: { id: count.id } });
      res.status(409).json({ error: `Cannot approve: count is ${now?.status}` });
      return;
    }
    if (e instanceof NegativeError) {
      res.status(409).json({ error: 'Cannot approve: stock would go below zero' });
      return;
    }
    throw e;
  }

  emitToCompany(user.companyId, 'stock:changed', { type: 'ADJUSTMENT', countId: count.id });
  res.json(toView((await findCount(count.id, user.companyId))!, user));
});

// POST /api/v1/counts/:id/reject  { reason }  → no stock change
countsRouter.post('/:id/reject', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const parsed = decideSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'A reason is required' });
    return;
  }
  const count = await findCount(req.params.id, user.companyId);
  if (!count) {
    res.status(404).json({ error: 'Count not found' });
    return;
  }
  if (!CAN_APPROVE.includes(user.role)) {
    res.status(403).json({ error: 'You are not allowed to reject counts' });
    return;
  }
  const changed = await prisma.stockCount.updateMany({
    where: { id: count.id, status: 'PENDING' },
    data: { status: 'REJECTED', decidedById: user.staffId, decidedAt: new Date(), reason: parsed.data.reason },
  });
  if (changed.count === 0) {
    res.status(409).json({ error: `Cannot reject: count is ${count.status}` });
    return;
  }
  res.json(toView((await findCount(count.id, user.companyId))!, user));
});
