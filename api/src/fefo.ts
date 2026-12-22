import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

// Thrown when the site does not have enough usable stock
export class ShortfallError extends Error {
  constructor(public available: number) {
    super('Not enough stock');
  }
}

// Start of today. A batch whose expiry date is before this is expired.
export function startOfToday() {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

export function isExpired(expiry: Date) {
  return expiry < startOfToday();
}

// FEFO = First Expiry, First Out.
// Picks stock of one item at one site from the batches that expire first.
// Expired and recalled batches are never picked. If one batch is not enough, it takes from the next one.
// Pass `db` to run it inside a transaction (issues lock the batches first).
export async function pickFefo(
  companyId: string,
  siteId: string,
  itemId: string,
  quantity: number,
  db: Prisma.TransactionClient = prisma,
) {
  // Stock per batch at this site (only batches that are not expired)
  const groups = await db.stockMovement.groupBy({
    by: ['batchId'],
    where: { companyId, siteId, batch: { itemId, expiry: { gte: startOfToday() }, recalledAt: null } },
    _sum: { quantity: true },
  });
  const batches = await db.batch.findMany({
    where: { id: { in: groups.map((g) => g.batchId) } },
  });

  // Batches that still have stock, earliest expiry first
  const available = groups
    .map((g) => ({ batch: batches.find((b) => b.id === g.batchId)!, qty: g._sum.quantity ?? 0 }))
    .filter((a) => a.qty > 0)
    .sort((a, b) => a.batch.expiry.getTime() - b.batch.expiry.getTime());

  const total = available.reduce((sum, a) => sum + a.qty, 0);
  if (total < quantity) throw new ShortfallError(total);

  // Take from each batch in order until we have the full quantity
  const lines: { batchId: string; quantity: number }[] = [];
  let left = quantity;
  for (const a of available) {
    if (left === 0) break;
    const take = Math.min(left, a.qty);
    lines.push({ batchId: a.batch.id, quantity: take });
    left -= take;
  }
  return lines;
}