import { prisma } from './prisma.js';

export const NEAR_EXPIRY_DAYS = 60; // BRD rule 8

const DAY = 24 * 60 * 60 * 1000;

// The return-to-supplier list (R35): every batch with stock at a site that expires
// within 60 days of `refDate`, or has already expired by then. Earliest expiry first.
// Stock is today's stock from the ledger; `refDate` only moves the 60-day window.
export async function buildReturnList(companyId: string, refDate: Date, siteId?: string) {
  const start = new Date(refDate);
  start.setUTCHours(0, 0, 0, 0);
  const until = new Date(start.getTime() + NEAR_EXPIRY_DAYS * DAY);

  const groups = await prisma.stockMovement.groupBy({
    by: ['siteId', 'batchId'],
    where: { companyId, ...(siteId ? { siteId } : {}), batch: { expiry: { lte: until } } },
    _sum: { quantity: true },
  });
  const withStock = groups.filter((g) => (g._sum.quantity ?? 0) > 0);

  const batches = await prisma.batch.findMany({
    where: { id: { in: withStock.map((g) => g.batchId) } },
    select: {
      id: true, batchNumber: true, expiry: true, supplierName: true, costPerPack: true,
      item: { select: { name: true, code: true } },
    },
  });
  const sites = await prisma.site.findMany({ where: { companyId }, select: { id: true, code: true } });
  const batchOf = new Map(batches.map((b) => [b.id, b]));
  const siteOf = new Map(sites.map((s) => [s.id, s.code]));

  const rows = withStock
    .map((g) => {
      const b = batchOf.get(g.batchId)!;
      return {
        site: siteOf.get(g.siteId),
        itemName: b.item.name,
        itemCode: b.item.code,
        batchNumber: b.batchNumber,
        expiry: b.expiry,
        expired: b.expiry < start,
        supplierName: b.supplierName,
        costPerPack: b.costPerPack === null ? null : Number(b.costPerPack),
        quantity: g._sum.quantity ?? 0,
      };
    })
    .sort((a, b) => a.expiry.getTime() - b.expiry.getTime() || a.itemName.localeCompare(b.itemName));

  // One block per supplier, as the printed return list needs (BRD section 9)
  const bySupplier = new Map<string, { supplierName: string; batches: number; units: number }>();
  for (const r of rows) {
    const name = r.supplierName ?? 'Unknown supplier';
    const s = bySupplier.get(name) ?? { supplierName: name, batches: 0, units: 0 };
    s.batches += 1;
    s.units += r.quantity;
    bySupplier.set(name, s);
  }

  return {
    date: start.toISOString().slice(0, 10),
    days: NEAR_EXPIRY_DAYS,
    total: rows.length,
    suppliers: [...bySupplier.values()].sort((a, b) => a.supplierName.localeCompare(b.supplierName)),
    rows,
  };
}
