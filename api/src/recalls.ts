import { Router } from 'express';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { requireAuth, type AuthUser } from './auth.js';
import { emitToCompany } from './realtime.js';

// Batch recall (change request from the client, Dec release).
// Recalling a batch blocks it everywhere at once: counter issue, transfer dispatch,
// receiving a transfer that is on the van, and new receipts. The list shows where the stock is.
export const recallsRouter = Router();
recallsRouter.use(requireAuth);

// Who can recall a batch (also who can return recalled stock from the van)
export const CAN_RECALL = ['ADMIN', 'WAREHOUSE_MANAGER', 'PHARMACIST'];

const recallSchema = z.object({
  batchNumber: z.string().trim().min(1),
  itemId: z.string().min(1).optional(), // needed only if two medicines share the batch number
  reason: z.string().trim().min(3),
});

// Save a blocked attempt to move a recalled batch (who, where, when). Called after the request was refused.
export async function logBlocked(
  companyId: string, staffId: string, siteId: string, action: string, lines: { batchId: string; quantity: number }[],
) {
  if (lines.length === 0) return;
  await prisma.recallBlock.createMany({
    data: lines.map((l) => ({ companyId, staffId, siteId, action, batchId: l.batchId, quantity: l.quantity })),
  });
}

// Where one batch is now: stock per site (warehouse and stores) and stock on the van
async function whereIs(companyId: string, batchId: string) {
  const perSite = await prisma.stockMovement.groupBy({
    by: ['siteId'],
    where: { companyId, batchId },
    _sum: { quantity: true },
  });
  const onVan = await prisma.transferLine.findMany({
    where: { batchId, transfer: { companyId, status: 'DISPATCHED' } },
    include: { transfer: { select: { fromSiteId: true, toSiteId: true } } },
  });
  const sites = await prisma.site.findMany({ where: { companyId } });
  const code = new Map(sites.map((s) => [s.id, s.code]));

  const atSites = perSite
    .filter((g) => (g._sum.quantity ?? 0) > 0)
    .map((g) => ({ siteId: g.siteId, site: code.get(g.siteId) ?? '?', quantity: g._sum.quantity ?? 0 }))
    .sort((a, b) => a.site.localeCompare(b.site));
  const inTransit = onVan.map((l) => ({
    from: code.get(l.transfer.fromSiteId) ?? '?',
    to: code.get(l.transfer.toSiteId) ?? '?',
    quantity: l.quantity,
  }));
  const total = atSites.reduce((s, a) => s + a.quantity, 0) + inTransit.reduce((s, t) => s + t.quantity, 0);

  // Stock already given out at the counter, so stores can follow up with the customer.
  // Only real issues are here: after the recall, issuing is blocked and nothing is saved.
  const issued = await prisma.issueLine.findMany({
    where: { batchId, issue: { companyId } },
    include: { issue: { include: { site: { select: { code: true } }, issuedBy: { select: { name: true } }, item: { select: { scheduleH: true } } } } },
    orderBy: { issue: { createdAt: 'desc' } },
  });
  const customerIssues = issued.map((l) => ({
    issueId: l.issue.id,
    site: l.issue.site.code,
    date: l.issue.createdAt,
    quantity: l.quantity,
    issuedBy: l.issue.issuedBy.name,
    patientName: l.issue.patientName,
    patientAddress: l.issue.patientAddress,
    prescriberName: l.issue.prescriberName,
    prescriberRegNo: l.issue.prescriberRegNo,
    // Schedule H entry made before patient details were required: flagged for the pharmacist's review
    patientMissing: l.issue.item.scheduleH && (!l.issue.patientName || !l.issue.patientAddress),
  }));
  // Blocked attempts after the recall: who tried, where, when
  const blocks = await prisma.recallBlock.findMany({
    where: { companyId, batchId },
    include: { site: { select: { code: true } }, staff: { select: { name: true, role: true } } },
    orderBy: { createdAt: 'desc' },
  });
  const blockedAttempts = blocks.map((b) => ({
    action: b.action, site: b.site.code, quantity: b.quantity, staff: b.staff.name, role: b.staff.role, date: b.createdAt,
  }));
  return { atSites, inTransit, total, customerIssues, blockedAttempts };
}

// POST /api/v1/recalls  → recall a batch by its batch number
recallsRouter.post('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  if (!CAN_RECALL.includes(user.role)) {
    res.status(403).json({ error: 'Your role cannot recall a batch' });
    return;
  }
  const parsed = recallSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Batch number and a reason are required' });
    return;
  }
  const { batchNumber, itemId, reason } = parsed.data;

  const matches = await prisma.batch.findMany({
    where: { batchNumber, item: { companyId: user.companyId }, ...(itemId ? { itemId } : {}) },
    include: { item: { select: { id: true, name: true } } },
  });
  if (matches.length === 0) {
    res.status(404).json({ error: `No batch ${batchNumber} found` });
    return;
  }
  if (matches.length > 1) {
    res.status(409).json({
      error: `More than one medicine has batch ${batchNumber}. Choose the medicine.`,
      choices: matches.map((b) => ({ itemId: b.item.id, itemName: b.item.name })),
    });
    return;
  }
  const batch = matches[0];
  if (batch.recalledAt) {
    res.status(409).json({ error: `Batch ${batchNumber} is already recalled` });
    return;
  }

  // One update blocks the batch everywhere at the same moment
  await prisma.batch.update({ where: { id: batch.id }, data: { recalledAt: new Date(), recallReason: reason } });
  emitToCompany(user.companyId, 'stock:changed', { type: 'RECALL', batchId: batch.id });

  res.status(201).json({
    batchId: batch.id,
    batchNumber: batch.batchNumber,
    itemName: batch.item.name,
    reason,
    ...(await whereIs(user.companyId, batch.id)),
  });
});

// GET /api/v1/recalls  → every recalled batch, with each site holding it and the stock on the van
recallsRouter.get('/', async (_req, res) => {
  const user = res.locals.user as AuthUser;
  const batches = await prisma.batch.findMany({
    where: { item: { companyId: user.companyId }, recalledAt: { not: null } },
    include: { item: { select: { name: true } } },
    orderBy: { recalledAt: 'desc' },
  });
  const rows = [];
  for (const b of batches) {
    rows.push({
      batchId: b.id,
      batchNumber: b.batchNumber,
      itemName: b.item.name,
      expiry: b.expiry,
      recalledAt: b.recalledAt,
      reason: b.recallReason,
      ...(await whereIs(user.companyId, b.id)),
    });
  }
  res.json(rows);
});
