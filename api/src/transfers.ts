import { Router, type Response } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { requireAuth, type AuthUser } from './auth.js';
import { emitToCompany } from './realtime.js';

export const transfersRouter = Router();
transfersRouter.use(requireAuth);

const createSchema = z.object({
  fromSiteId: z.string().min(1),
  toSiteId: z.string().min(1),
  lines: z
    .array(
      z.object({
        batchId: z.string().min(1),
        quantity: z.number().int().positive(),
      }),
    )
    .min(1),
});

type TransferWithLines = Prisma.TransferGetPayload<{ include: { lines: true } }>;

// Shape we send back. In transit = everything on the transfer while it is DISPATCHED.
function toView(t: TransferWithLines) {
  const total = t.lines.reduce((sum, l) => sum + l.quantity, 0);
  return {
    id: t.id,
    fromSiteId: t.fromSiteId,
    toSiteId: t.toSiteId,
    status: t.status,
    dispatchedAt: t.dispatchedAt,
    receivedAt: t.receivedAt,
    lines: t.lines.map((l) => ({ id: l.id, batchId: l.batchId, quantity: l.quantity })),
    inTransit: t.status === 'DISPATCHED' ? total : 0,
  };
}

// Thrown inside a transaction to cancel it
class StepError extends Error {}
class StockError extends Error {}

// Send 409 with the transfer's real status
async function sendStepError(res: Response, id: string, action: string) {
  const t = await prisma.transfer.findUnique({ where: { id } });
  res.status(409).json({ error: `Cannot ${action}: transfer is ${t?.status}` });
}

function findTransfer(id: string, companyId: string) {
  return prisma.transfer.findFirst({ where: { id, companyId }, include: { lines: true } });
}

// POST /api/v1/transfers  → creates a DRAFT
transfersRouter.post('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'fromSiteId, toSiteId and lines are required' });
    return;
  }
  const { fromSiteId, toSiteId, lines } = parsed.data;
  if (fromSiteId === toSiteId) {
    res.status(400).json({ error: 'From and to site must be different' });
    return;
  }

  // Both sites and all batches must belong to the user's company
  const siteCount = await prisma.site.count({
    where: { id: { in: [fromSiteId, toSiteId] }, companyId: user.companyId },
  });
  const batchIds = [...new Set(lines.map((l) => l.batchId))];
  const batchCount = await prisma.batch.count({
    where: { id: { in: batchIds }, item: { companyId: user.companyId } },
  });
  if (siteCount !== 2 || batchCount !== batchIds.length) {
    res.status(404).json({ error: 'Site or batch not found' });
    return;
  }

  const transfer = await prisma.transfer.create({
    data: { companyId: user.companyId, fromSiteId, toSiteId, lines: { create: lines } },
    include: { lines: true },
  });
  res.status(201).json(toView(transfer));
});

// GET /api/v1/transfers/:id
transfersRouter.get('/:id', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const transfer = await findTransfer(req.params.id, user.companyId);
  if (!transfer) {
    res.status(404).json({ error: 'Transfer not found' });
    return;
  }
  res.json(toView(transfer));
});

// POST /api/v1/transfers/:id/dispatch  → DRAFT to DISPATCHED, stock leaves the source
transfersRouter.post('/:id/dispatch', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const transfer = await findTransfer(req.params.id, user.companyId);
  if (!transfer) {
    res.status(404).json({ error: 'Transfer not found' });
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Status check + change in one step: only a DRAFT can be dispatched
      const changed = await tx.transfer.updateMany({
        where: { id: transfer.id, status: 'DRAFT' },
        data: { status: 'DISPATCHED', dispatchedAt: new Date() },
      });
      if (changed.count === 0) throw new StepError();

      // How much of each batch we need (a batch can be on more than one line)
      const needed = new Map<string, number>();
      for (const l of transfer.lines) {
        needed.set(l.batchId, (needed.get(l.batchId) ?? 0) + l.quantity);
      }

      // The source site must have enough stock of each batch
      for (const [batchId, qty] of needed) {
        const stock = await tx.stockMovement.aggregate({
          where: { companyId: user.companyId, siteId: transfer.fromSiteId, batchId },
          _sum: { quantity: true },
        });
        if ((stock._sum.quantity ?? 0) < qty) throw new StockError();
      }

      // Ledger: stock leaves the source site
      await tx.stockMovement.createMany({
        data: transfer.lines.map((l) => ({
          companyId: user.companyId,
          siteId: transfer.fromSiteId,
          batchId: l.batchId,
          type: 'TRANSFER_OUT' as const,
          quantity: -l.quantity,
          actorId: user.staffId,
          reason: `Transfer ${transfer.id}`,
        })),
      });
    });
  } catch (e) {
    if (e instanceof StepError) return sendStepError(res, transfer.id, 'dispatch');
    if (e instanceof StockError) {
      res.status(409).json({ error: 'Not enough stock at the source site' });
      return;
    }
    throw e;
  }

  // Tell every open screen of this company that stock changed
  emitToCompany(user.companyId, 'stock:changed', { type: 'TRANSFER_OUT', transferId: transfer.id });

  res.json(toView((await findTransfer(transfer.id, user.companyId))!));
});

// POST /api/v1/transfers/:id/receive  → DISPATCHED to RECEIVED, stock enters the destination
transfersRouter.post('/:id/receive', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const transfer = await findTransfer(req.params.id, user.companyId);
  if (!transfer) {
    res.status(404).json({ error: 'Transfer not found' });
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Only a DISPATCHED transfer can be received (never a DRAFT, never twice)
      const changed = await tx.transfer.updateMany({
        where: { id: transfer.id, status: 'DISPATCHED' },
        data: { status: 'RECEIVED', receivedAt: new Date() },
      });
      if (changed.count === 0) throw new StepError();

      // Ledger: stock enters the destination site
      await tx.stockMovement.createMany({
        data: transfer.lines.map((l) => ({
          companyId: user.companyId,
          siteId: transfer.toSiteId,
          batchId: l.batchId,
          type: 'TRANSFER_IN' as const,
          quantity: l.quantity,
          actorId: user.staffId,
          reason: `Transfer ${transfer.id}`,
        })),
      });
    });
  } catch (e) {
    if (e instanceof StepError) return sendStepError(res, transfer.id, 'receive');
    throw e;
  }

  // Tell every open screen of this company that stock changed
  emitToCompany(user.companyId, 'stock:changed', { type: 'TRANSFER_IN', transferId: transfer.id });

  res.json(toView((await findTransfer(transfer.id, user.companyId))!));
});