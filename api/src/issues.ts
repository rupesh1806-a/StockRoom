import { Router } from 'express';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { requireAuth, type AuthUser } from './auth.js';
import { emitToCompany } from './realtime.js';
import { pickFefo, ShortfallError } from './fefo.js';
import { logBlocked } from './recalls.js';

export const issuesRouter = Router();
issuesRouter.use(requireAuth);

// Who can issue (BRD section 6). Schedule H: only a Pharmacist (R31).
const CAN_ISSUE = ['ADMIN', 'WAREHOUSE_MANAGER', 'PHARMACIST', 'STORE_MANAGER', 'STORE_STAFF'];
const CAN_ISSUE_SCHEDULE_H = ['PHARMACIST'];
// These roles may act at any site; everyone else only at their own site (R2)
const ANY_SITE = ['ADMIN', 'WAREHOUSE_MANAGER'];

const dateText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');

const createSchema = z
  .object({
    siteId: z.string().min(1),
    itemId: z.string().min(1).optional(),
    productId: z.string().min(1).optional(), // same as itemId (the fixed addresses say "product")
    quantity: z.number().int().positive(),
    prescriberName: z.string().trim().min(2).optional(),
    prescriberRegNo: z.string().trim().min(2).optional(),
    prescriptionDate: dateText.optional(),
    patientName: z.string().trim().min(2).optional(),
    patientAddress: z.string().trim().min(5).optional(),
  })
  .refine((b) => Boolean(b.itemId ?? b.productId));

// Thrown inside the transaction to cancel it
class NotEnoughError extends Error {
  constructor(public available: number) {
    super('Not enough stock');
  }
}

type IssueRow = {
  id: string; siteId: string; quantity: number; createdAt: Date;
  prescriberName: string | null; prescriberRegNo: string | null; prescriptionDate: Date | null;
  patientName: string | null; patientAddress: string | null;
  site: { code: string }; item: { id: string; name: string; scheduleH: boolean }; issuedBy: { name: string; role: string };
  lines: { batchId: string; quantity: number; batch: { batchNumber: string; expiry: Date } }[];
};

const include = {
  site: { select: { code: true } },
  item: { select: { id: true, name: true, scheduleH: true } },
  issuedBy: { select: { name: true, role: true } },
  lines: { include: { batch: { select: { batchNumber: true, expiry: true } } } },
} as const;

function toView(i: IssueRow) {
  return {
    id: i.id,
    siteId: i.siteId,
    site: i.site.code,
    itemId: i.item.id,
    itemName: i.item.name,
    scheduleH: i.item.scheduleH,
    quantity: i.quantity,
    issuedBy: i.issuedBy.name,
    issuedByRole: i.issuedBy.role,
    prescriberName: i.prescriberName,
    prescriberRegNo: i.prescriberRegNo,
    prescriptionDate: i.prescriptionDate,
    patientName: i.patientName,
    patientAddress: i.patientAddress,
    patientMissing: i.item.scheduleH && (!i.patientName || !i.patientAddress),
    createdAt: i.createdAt,
    lines: i.lines.map((l) => ({ batchId: l.batchId, batchNumber: l.batch.batchNumber, expiry: l.batch.expiry, quantity: l.quantity })),
  };
}

// POST /api/v1/issues  → give stock out at the counter, earliest expiry first (R28, R29)
issuesRouter.post('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  if (!CAN_ISSUE.includes(user.role)) {
    res.status(403).json({ error: 'Your role cannot issue stock' });
    return;
  }
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'siteId, itemId and a whole positive quantity are required' });
    return;
  }
  const body = parsed.data;
  const itemId = (body.itemId ?? body.productId)!;

  const site = await prisma.site.findFirst({ where: { id: body.siteId, companyId: user.companyId } });
  const item = await prisma.item.findFirst({ where: { id: itemId, companyId: user.companyId } });
  if (!site || !item) {
    res.status(404).json({ error: site ? 'Item not found' : 'Site not found' });
    return;
  }

  // R2: a user can act only at their own site
  if (!ANY_SITE.includes(user.role)) {
    const staff = await prisma.staff.findUnique({ where: { id: user.staffId }, select: { siteId: true } });
    if (staff?.siteId && staff.siteId !== site.id) {
      res.status(403).json({ error: 'You can issue only at your own site' });
      return;
    }
  }

  // Schedule H: checked here on the server, so it holds even if someone skips the screen (R31, R32)
  let prescriptionDate: Date | null = null;
  if (item.scheduleH) {
    if (!CAN_ISSUE_SCHEDULE_H.includes(user.role)) {
      res.status(403).json({ error: 'Only a Pharmacist can issue a Schedule H item' });
      return;
    }
    if (!body.prescriberName || !body.prescriberRegNo || !body.prescriptionDate || !body.patientName || !body.patientAddress) {
      res.status(400).json({ error: 'Schedule H: patient name and address, prescriber name, registration number and prescription date are required' });
      return;
    }
    prescriptionDate = new Date(`${body.prescriptionDate}T00:00:00Z`);
    if (Number.isNaN(prescriptionDate.getTime()) || prescriptionDate.getTime() > Date.now()) {
      res.status(400).json({ error: 'Prescription date must be a real date, not in the future' });
      return;
    }
  }

  let issueId: string;
  try {
    issueId = await prisma.$transaction(async (tx) => {
      // Lock this item's batches so two issues at the same moment cannot both take the last units (R11, R13)
      await tx.$queryRaw`SELECT id FROM "Batch" WHERE "itemId" = ${item.id} FOR UPDATE`;

      let lines;
      try {
        lines = await pickFefo(user.companyId, site.id, item.id, body.quantity, tx);
      } catch (e) {
        if (e instanceof ShortfallError) throw new NotEnoughError(e.available);
        throw e;
      }

      const issue = await tx.issue.create({
        data: {
          companyId: user.companyId,
          siteId: site.id,
          itemId: item.id,
          quantity: body.quantity,
          issuedById: user.staffId,
          prescriberName: item.scheduleH ? body.prescriberName : null,
          prescriberRegNo: item.scheduleH ? body.prescriberRegNo : null,
          prescriptionDate,
          patientName: item.scheduleH ? body.patientName : null,
          patientAddress: item.scheduleH ? body.patientAddress : null,
          lines: { create: lines },
        },
      });

      // Ledger: stock leaves the site
      await tx.stockMovement.createMany({
        data: lines.map((l) => ({
          companyId: user.companyId,
          siteId: site.id,
          batchId: l.batchId,
          type: 'ISSUE' as const,
          quantity: -l.quantity,
          actorId: user.staffId,
          reason: `Issue ${issue.id}`,
        })),
      });
      return issue.id;
    });
  } catch (e) {
    if (e instanceof NotEnoughError) {
      // Was recalled stock on the shelf? Then this was an attempt to issue a recalled batch: log it.
      const recalled = await prisma.stockMovement.groupBy({
        by: ['batchId'],
        where: { companyId: user.companyId, siteId: site.id, batch: { itemId: item.id, recalledAt: { not: null } } },
        _sum: { quantity: true },
      });
      const held = recalled.filter((r) => (r._sum.quantity ?? 0) > 0);
      if (held.length > 0) {
        await logBlocked(user.companyId, user.staffId, site.id, 'ISSUE', held.map((r) => ({ batchId: r.batchId, quantity: body.quantity })));
        res.status(409).json({
          error: `Not enough usable stock of ${item.name} at ${site.code}: a batch on the shelf is recalled. This attempt has been logged.`,
          requested: body.quantity,
          available: e.available,
        });
        return;
      }
      res.status(409).json({
        error: `Not enough usable stock of ${item.name} at ${site.code} (expired batches are never issued)`,
        requested: body.quantity,
        available: e.available,
      });
      return;
    }
    throw e;
  }

  emitToCompany(user.companyId, 'stock:changed', { type: 'ISSUE', issueId });
  const issue = await prisma.issue.findUniqueOrThrow({ where: { id: issueId }, include });
  res.status(201).json(toView(issue));
});

// GET /api/v1/issues?from=YYYY-MM-DD&to=YYYY-MM-DD&scheduleH=true&siteId=
// With scheduleH=true this is the Schedule H register for any period (R33)
issuesRouter.get('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const q = req.query;
  const from = typeof q.from === 'string' && dateText.safeParse(q.from).success ? new Date(`${q.from}T00:00:00Z`) : undefined;
  const to = typeof q.to === 'string' && dateText.safeParse(q.to).success ? new Date(`${q.to}T23:59:59.999Z`) : undefined;
  const issues = await prisma.issue.findMany({
    where: {
      companyId: user.companyId,
      ...(typeof q.siteId === 'string' && q.siteId ? { siteId: q.siteId } : {}),
      ...(q.scheduleH === 'true' ? { item: { scheduleH: true } } : {}),
      // missingPatient=true → Schedule H entries without patient details (made before they were required)
      ...(q.missingPatient === 'true' ? { item: { scheduleH: true }, OR: [{ patientName: null }, { patientAddress: null }] } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    },
    include,
    orderBy: { createdAt: 'desc' },
    take: 500,
  });
  res.json(issues.map(toView));
});
