import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { requireAuth, type AuthUser } from './auth.js';
import { logBlocked } from './recalls.js';
import { emitToCompany } from './realtime.js';

// ---------- Purchase orders ----------
export const purchaseOrdersRouter = Router();
purchaseOrdersRouter.use(requireAuth);

const createPoSchema = z.object({
  poNumber: z.string().trim().min(1),
  siteId: z.string().min(1),
  supplierName: z.string().trim().min(1),
  lines: z
    .array(
      z.object({
        itemId: z.string().min(1),
        orderedQty: z.number().int().positive(),
      }),
    )
    .min(1),
});

// Each line also brings its medicine's name, for the screen
const withLines = { lines: { include: { item: { select: { name: true } } } } } as const;
type PoWithLines = Prisma.PurchaseOrderGetPayload<{ include: typeof withLines }>;

// Shape we send back: every line shows how much is still open
function toView(po: PoWithLines) {
  return {
    id: po.id,
    poNumber: po.poNumber,
    supplierName: po.supplierName,
    siteId: po.siteId,
    lines: po.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId,
      itemName: l.item.name,
      orderedQty: l.orderedQty,
      receivedQty: l.receivedQty,
      openQty: l.orderedQty - l.receivedQty,
    })),
  };
}

// POST /api/v1/purchase-orders
purchaseOrdersRouter.post('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const parsed = createPoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'poNumber, siteId, supplierName and lines are required' });
    return;
  }
  const { poNumber, siteId, supplierName, lines } = parsed.data;

  // Site and items must belong to the user's company
  const site = await prisma.site.findFirst({ where: { id: siteId, companyId: user.companyId } });
  if (!site) {
    res.status(404).json({ error: 'Site not found' });
    return;
  }
  const itemIds = [...new Set(lines.map((l) => l.itemId))];
  const itemCount = await prisma.item.count({
    where: { id: { in: itemIds }, companyId: user.companyId },
  });
  if (itemCount !== itemIds.length) {
    res.status(404).json({ error: 'Item not found' });
    return;
  }

  try {
    const po = await prisma.purchaseOrder.create({
      data: {
        companyId: user.companyId,
        siteId,
        poNumber,
        supplierName,
        lines: { create: lines },
      },
      include: withLines,
    });
    res.status(201).json(toView(po));
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') {
      res.status(409).json({ error: 'PO number already exists' });
      return;
    }
    throw e;
  }
});

// GET /api/v1/purchase-orders  → newest first, for the Receiving screen
purchaseOrdersRouter.get('/', async (_req, res) => {
  const user = res.locals.user as AuthUser;
  const pos = await prisma.purchaseOrder.findMany({
    where: { companyId: user.companyId },
    include: withLines,
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.json(pos.map(toView));
});

// GET /api/v1/purchase-orders/:id
purchaseOrdersRouter.get('/:id', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: req.params.id, companyId: user.companyId },
    include: withLines,
  });
  if (!po) {
    res.status(404).json({ error: 'Purchase order not found' });
    return;
  }
  res.json(toView(po));
});

// ---------- Receipts ----------
export const receiptsRouter = Router();
receiptsRouter.use(requireAuth);

const receiptSchema = z.object({
  poLineId: z.string().min(1),
  quantity: z.number().int().positive(),
  batchNumber: z.string().trim().min(1),
  expiry: z.coerce.date(),
});

class OverReceiptError extends Error {}
class RecalledError extends Error {
  constructor(public batchId: string) {
    super('Batch recalled');
  }
}

// POST /api/v1/receipts
receiptsRouter.post('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const parsed = receiptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'poLineId, quantity, batchNumber and expiry are required' });
    return;
  }
  const { poLineId, quantity, batchNumber, expiry } = parsed.data;

  // The PO line must belong to the user's company
  const line = await prisma.purchaseOrderLine.findFirst({
    where: { id: poLineId, po: { companyId: user.companyId } },
    include: { po: true },
  });
  if (!line) {
    res.status(404).json({ error: 'Purchase order line not found' });
    return;
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      // One atomic SQL step: add only if the total stays within the ordered quantity.
      // If two receipts arrive at the same time, the database lets only the valid one through.
      const count = await tx.$executeRaw`
        UPDATE "PurchaseOrderLine"
        SET "receivedQty" = "receivedQty" + ${quantity}
        WHERE "id" = ${line.id} AND "receivedQty" + ${quantity} <= "orderedQty"`;
      if (count === 0) throw new OverReceiptError();

      // Find or create the batch (batch number + expiry are required)
      const batch = await tx.batch.upsert({
        where: { itemId_batchNumber: { itemId: line.itemId, batchNumber } },
        update: {},
        create: { itemId: line.itemId, batchNumber, expiry },
      });
      // A recalled batch cannot be taken into stock again
      if (batch.recalledAt) throw new RecalledError(batch.id);

      // Ledger: stock goes up only through a RECEIPT movement
      await tx.stockMovement.create({
        data: {
          companyId: user.companyId,
          siteId: line.po.siteId,
          batchId: batch.id,
          type: 'RECEIPT',
          quantity,
          actorId: user.staffId,
          reason: `PO ${line.po.poNumber}`,
        },
      });

      return tx.purchaseOrderLine.findUniqueOrThrow({ where: { id: line.id } });
    });

        // Tell every open screen of this company that stock changed
    emitToCompany(user.companyId, 'stock:changed', { type: 'RECEIPT', itemId: line.itemId });

    res.status(201).json({
      poLineId: updated.id,
      orderedQty: updated.orderedQty,
      receivedQty: updated.receivedQty,
      openQty: updated.orderedQty - updated.receivedQty,
    });
  } catch (e) {
    if (e instanceof OverReceiptError) {
      const fresh = await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: line.id } });
      res.status(409).json({
        error: 'Over-receipt: this would take received above the ordered quantity',
        orderedQty: fresh.orderedQty,
        receivedQty: fresh.receivedQty,
        openQty: fresh.orderedQty - fresh.receivedQty,
      });
      return;
    }
    if (e instanceof RecalledError) {
      await logBlocked(user.companyId, user.staffId, line.po.siteId, 'RECEIPT', [{ batchId: e.batchId, quantity }]);
      res.status(409).json({ error: `Batch ${batchNumber} is recalled and cannot be received` });
      return;
    }
    throw e;
  }
});