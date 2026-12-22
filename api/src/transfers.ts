import { Router, type Response } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { requireAuth, type AuthUser } from './auth.js';
import { emitToCompany } from './realtime.js';
import { pickFefo, isExpired, ShortfallError } from './fefo.js';
import { CAN_RECALL, logBlocked } from './recalls.js';

export const transfersRouter = Router();
transfersRouter.use(requireAuth);

// Each line gives EITHER a batchId (pick this batch) OR an itemId (system picks batches by FEFO)
const lineSchema = z
  .object({
    batchId: z.string().min(1).optional(),
    itemId: z.string().min(1).optional(),
    quantity: z.number().int().positive(),
  })
  .refine((l) => Boolean(l.batchId) !== Boolean(l.itemId));

const createSchema = z.object({
  fromSiteId: z.string().min(1),
  toSiteId: z.string().min(1),
  lines: z.array(lineSchema).min(1),
  // Send recalled stock to the warehouse: the only move allowed for a recalled batch
  recallReturn: z.boolean().optional(),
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
    returnedAt: t.returnedAt,
    recallReturn: t.recallReturn,
    lines: t.lines.map((l) => ({ id: l.id, batchId: l.batchId, quantity: l.quantity })),
    inTransit: t.status === 'DISPATCHED' ? total : 0,
  };
}

// Thrown inside a transaction to cancel it
class StepError extends Error {}
class StockError extends Error {}
class ExpiredError extends Error {}
class RecalledError extends Error {
  constructor(public batchNumber: string, public batchId: string) {
    super('Batch recalled');
  }
}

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
    res.status(400).json({ error: 'fromSiteId, toSiteId and lines (each with batchId or itemId) are required' });
    return;
  }
  const { fromSiteId, toSiteId, lines } = parsed.data;
  const recallReturn = parsed.data.recallReturn === true;
  if (fromSiteId === toSiteId) {
    res.status(400).json({ error: 'From and to site must be different' });
    return;
  }

  // Both sites must belong to the user's company
  const siteCount = await prisma.site.count({
    where: { id: { in: [fromSiteId, toSiteId] }, companyId: user.companyId },
  });
  if (siteCount !== 2) {
    res.status(404).json({ error: 'Site not found' });
    return;
  }

  // Recall return: same roles as the recall, only to the warehouse, only recalled batches chosen by hand
  if (recallReturn) {
    if (!CAN_RECALL.includes(user.role)) {
      res.status(403).json({ error: 'Your role cannot send recalled stock to the warehouse' });
      return;
    }
    const to = await prisma.site.findUniqueOrThrow({ where: { id: toSiteId } });
    if (to.type !== 'WAREHOUSE') {
      res.status(400).json({ error: 'Recalled stock can be sent only to the warehouse' });
      return;
    }
    if (lines.some((l) => !l.batchId)) {
      res.status(400).json({ error: 'Choose the recalled batch for each line' });
      return;
    }
  }

  // Turn every line into batch lines
  const batchLines: { batchId: string; quantity: number }[] = [];
  for (const line of lines) {
    if (line.batchId) {
      // A batch was chosen by hand: it must be ours and not expired
      const batch = await prisma.batch.findFirst({
        where: { id: line.batchId, item: { companyId: user.companyId } },
      });
      if (!batch) {
        res.status(404).json({ error: 'Batch not found' });
        return;
      }
      if (recallReturn) {
        if (!batch.recalledAt) {
          res.status(409).json({ error: `Batch ${batch.batchNumber} is not recalled; use a normal transfer` });
          return;
        }
        batchLines.push({ batchId: batch.id, quantity: line.quantity });
        continue;
      }
      if (isExpired(batch.expiry)) {
        res.status(409).json({ error: `Batch ${batch.batchNumber} is expired and cannot be transferred` });
        return;
      }
      if (batch.recalledAt) {
        await logBlocked(user.companyId, user.staffId, fromSiteId, 'TRANSFER', [{ batchId: batch.id, quantity: line.quantity }]);
        res.status(409).json({ error: `Batch ${batch.batchNumber} is recalled and cannot be transferred` });
        return;
      }
      batchLines.push({ batchId: batch.id, quantity: line.quantity });
    } else {
      // Only the item was given: the system picks batches, earliest expiry first
      const item = await prisma.item.findFirst({
        where: { id: line.itemId, companyId: user.companyId },
      });
      if (!item) {
        res.status(404).json({ error: 'Item not found' });
        return;
      }
      try {
        batchLines.push(...(await pickFefo(user.companyId, fromSiteId, item.id, line.quantity)));
      } catch (e) {
        if (e instanceof ShortfallError) {
          res.status(409).json({
            error: `Not enough usable stock of ${item.name} at the source site`,
            requested: line.quantity,
            available: e.available,
          });
          return;
        }
        throw e;
      }
    }
  }

  const transfer = await prisma.transfer.create({
    data: { companyId: user.companyId, fromSiteId, toSiteId, recallReturn, createdById: user.staffId, lines: { create: batchLines } },
    include: { lines: true },
  });
  res.status(201).json(toView(transfer));
});

// GET /api/v1/transfers  → newest first, for the Transfers screen
transfersRouter.get('/', async (_req, res) => {
  const user = res.locals.user as AuthUser;
  const transfers = await prisma.transfer.findMany({
    where: { companyId: user.companyId },
    include: {
      lines: true,
      // Who did each step (saved for every transfer from the recall release on)
      createdBy: { select: { name: true } },
      dispatchedBy: { select: { name: true } },
      receivedBy: { select: { name: true } },
      returnedBy: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  // Medicine name of every batch on these transfers
  const batches = await prisma.batch.findMany({
    where: { id: { in: transfers.flatMap((t) => t.lines.map((l) => l.batchId)) } },
    select: { id: true, batchNumber: true, item: { select: { name: true } } },
  });
  const nameOf = new Map(batches.map((b) => [b.id, `${b.item.name} (${b.batchNumber})`]));
  res.json(
    transfers.map((t) => ({
      ...toView(t),
      createdAt: t.createdAt,
      createdBy: t.createdBy?.name ?? null,
      dispatchedBy: t.dispatchedBy?.name ?? null,
      receivedBy: t.receivedBy?.name ?? null,
      returnedBy: t.returnedBy?.name ?? null,
      lines: t.lines.map((l) => ({ id: l.id, batchId: l.batchId, quantity: l.quantity, name: nameOf.get(l.batchId) })),
    })),
  );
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
  if (transfer.recallReturn && !CAN_RECALL.includes(user.role)) {
    res.status(403).json({ error: 'Only Admin, Warehouse Manager or Pharmacist can move recalled stock' });
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Status check + change in one step: only a DRAFT can be dispatched
      const changed = await tx.transfer.updateMany({
        where: { id: transfer.id, status: 'DRAFT' },
        data: { status: 'DISPATCHED', dispatchedAt: new Date(), dispatchedById: user.staffId },
      });
      if (changed.count === 0) throw new StepError();

      // An expired batch can never leave (it may have expired since the draft was made)
      const lineBatches = await tx.batch.findMany({
        where: { id: { in: transfer.lines.map((l) => l.batchId) } },
      });
      // (A recall return carries only recalled stock to the warehouse, so these checks do not apply to it.)
      if (!transfer.recallReturn) {
        if (lineBatches.some((b) => isExpired(b.expiry))) throw new ExpiredError();
        // A recalled batch can never leave either
        const recalled = lineBatches.find((b) => b.recalledAt);
        if (recalled) throw new RecalledError(recalled.batchNumber, recalled.id);
      }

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
    if (e instanceof ExpiredError) {
      res.status(409).json({ error: 'Cannot dispatch: a batch on this transfer is expired' });
      return;
    }
    if (e instanceof RecalledError) {
      await logBlocked(user.companyId, user.staffId, transfer.fromSiteId, 'DISPATCH', transfer.lines.filter((l) => l.batchId === e.batchId));
      res.status(409).json({ error: `Cannot dispatch: batch ${e.batchNumber} is recalled` });
      return;
    }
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
  if (transfer.recallReturn && !CAN_RECALL.includes(user.role)) {
    res.status(403).json({ error: 'Only Admin, Warehouse Manager or Pharmacist can move recalled stock' });
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Only a DISPATCHED transfer can be received (never a DRAFT, never twice)
      const changed = await tx.transfer.updateMany({
        where: { id: transfer.id, status: 'DISPATCHED' },
        data: { status: 'RECEIVED', receivedAt: new Date(), receivedById: user.staffId },
      });
      if (changed.count === 0) throw new StepError();

      // Recall: a batch recalled while on the van is blocked on arrival too.
      // The transfer stays DISPATCHED, so the stock never enters the store.
      const recalled = transfer.recallReturn
        ? null // a recall return is how recalled stock reaches the warehouse
        : await tx.batch.findFirst({
            where: { id: { in: transfer.lines.map((l) => l.batchId) }, recalledAt: { not: null } },
          });
      if (recalled) throw new RecalledError(recalled.batchNumber, recalled.id);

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
    if (e instanceof RecalledError) {
      await logBlocked(user.companyId, user.staffId, transfer.toSiteId, 'RECEIVE', transfer.lines.filter((l) => l.batchId === e.batchId));
      res.status(409).json({ error: `Cannot receive: batch ${e.batchNumber} is recalled. Keep it aside for return.` });
      return;
    }
    throw e;
  }

  // Tell every open screen of this company that stock changed
  emitToCompany(user.companyId, 'stock:changed', { type: 'TRANSFER_IN', transferId: transfer.id });

  res.json(toView((await findTransfer(transfer.id, user.companyId))!));
});
// POST /api/v1/transfers/:id/return  → DISPATCHED to RETURNED: recalled stock on the van goes back
// to the site it came from. Only the roles that can recall may do this. Who and when are saved.
transfersRouter.post('/:id/return', async (req, res) => {
  const user = res.locals.user as AuthUser;
  if (!CAN_RECALL.includes(user.role)) {
    res.status(403).json({ error: 'Your role cannot return a transfer' });
    return;
  }
  const transfer = await findTransfer(req.params.id, user.companyId);
  if (!transfer) {
    res.status(404).json({ error: 'Transfer not found' });
    return;
  }
  if (transfer.recallReturn) {
    res.status(409).json({ error: 'This transfer is already taking recalled stock to the warehouse' });
    return;
  }
  const recalled = await prisma.batch.count({
    where: { id: { in: transfer.lines.map((l) => l.batchId) }, recalledAt: { not: null } },
  });
  if (recalled === 0) {
    res.status(409).json({ error: 'Only a transfer with a recalled batch can be returned' });
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Only a transfer that is on the van can be returned (never twice)
      const changed = await tx.transfer.updateMany({
        where: { id: transfer.id, status: 'DISPATCHED' },
        data: { status: 'RETURNED', returnedAt: new Date(), returnedById: user.staffId },
      });
      if (changed.count === 0) throw new StepError();

      // Ledger: the stock is back at the source site (still recalled, so still blocked there)
      await tx.stockMovement.createMany({
        data: transfer.lines.map((l) => ({
          companyId: user.companyId,
          siteId: transfer.fromSiteId,
          batchId: l.batchId,
          type: 'TRANSFER_IN' as const,
          quantity: l.quantity,
          actorId: user.staffId,
          reason: `Returned transfer ${transfer.id} (recall)`,
        })),
      });
    });
  } catch (e) {
    if (e instanceof StepError) return sendStepError(res, transfer.id, 'return');
    throw e;
  }

  emitToCompany(user.companyId, 'stock:changed', { type: 'TRANSFER_RETURN', transferId: transfer.id });
  res.json(toView((await findTransfer(transfer.id, user.companyId))!));
});
