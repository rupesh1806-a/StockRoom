import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'parallel-test-pass';
const run = Date.now(); // unique names for every test run

let companyId: string;
let siteId: string;
let itemId: string;
let token: string;

beforeAll(async () => {
  // A company with 1 warehouse, 1 user and 1 item (no stock yet)
  const company = await prisma.company.create({ data: { name: `Parallel Test ${run}` } });
  companyId = company.id;
  const site = await prisma.site.create({
    data: { companyId, code: 'WH', name: 'Warehouse', type: 'WAREHOUSE' },
  });
  siteId = site.id;
  const staff = await prisma.staff.create({
    data: {
      companyId,
      name: 'Receiver',
      email: `parallel-${run}@test.local`,
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      role: 'WAREHOUSE_MANAGER',
    },
  });
  const item = await prisma.item.create({
    data: { companyId, code: 'AMOX500', name: 'Amoxicillin 500mg' },
  });
  itemId = item.id;

  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: staff.email, password: PASSWORD });
  token = login.body.token;
});

afterAll(async () => {
  await prisma.stockMovement.deleteMany({ where: { companyId } });
  await prisma.batch.deleteMany({ where: { item: { companyId } } });
  await prisma.purchaseOrderLine.deleteMany({ where: { po: { companyId } } });
  await prisma.purchaseOrder.deleteMany({ where: { companyId } });
  await prisma.item.deleteMany({ where: { companyId } });
  await prisma.staff.deleteMany({ where: { companyId } });
  await prisma.site.deleteMany({ where: { companyId } });
  await prisma.company.deleteMany({ where: { id: companyId } });
  await prisma.$disconnect();
});

// Make a purchase order for this item and return its line id
async function makePoLine(poNumber: string, orderedQty: number) {
  const po = await request(app)
    .post('/api/v1/purchase-orders')
    .set('Authorization', `Bearer ${token}`)
    .send({ poNumber, siteId, supplierName: 'Test Supplier', lines: [{ itemId, orderedQty }] });
  return po.body.lines[0].id as string;
}

// Send 50 receipts at the same moment (not one after another)
function fiftyAtOnce(poLineId: string, quantity: number, batchNumber: string) {
  return Promise.all(
    Array.from({ length: 50 }, () =>
      request(app)
        .post('/api/v1/receipts')
        .set('Authorization', `Bearer ${token}`)
        .send({ poLineId, quantity, batchNumber, expiry: '2028-01-31' }),
    ),
  );
}

// Stock the API shows, and the plain sum of every movement row in the ledger
async function stockAndLedger() {
  const res = await request(app)
    .get(`/api/v1/stock?productId=${itemId}`)
    .set('Authorization', `Bearer ${token}`);
  const sum = await prisma.stockMovement.aggregate({
    where: { companyId, batch: { itemId } },
    _sum: { quantity: true },
  });
  return { stock: res.body.total as number, ledger: sum._sum.quantity ?? 0 };
}

describe('50 parallel entries on one item', () => {
  it('50 receipts at once all save, and stock equals the sum of movements', async () => {
    const lineId = await makePoLine(`PO-A-${run}`, 200);

    const results = await fiftyAtOnce(lineId, 2, 'B-PAR-1');

    expect(results.every((r) => r.status === 201)).toBe(true);
    const { stock, ledger } = await stockAndLedger();
    expect(stock).toBe(100); // 50 x 2
    expect(stock).toBe(ledger);
  });

  it('50 receipts at once against 30 open: exactly 30 save, 20 are refused', async () => {
    const before = await stockAndLedger();
    const lineId = await makePoLine(`PO-B-${run}`, 30);

    const results = await fiftyAtOnce(lineId, 1, 'B-PAR-2');

    const saved = results.filter((r) => r.status === 201).length;
    const refused = results.filter((r) => r.status === 409).length;
    expect(saved).toBe(30);
    expect(refused).toBe(20);

    const line = await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: lineId } });
    expect(line.receivedQty).toBe(30); // never above the ordered quantity

    const after = await stockAndLedger();
    expect(after.stock - before.stock).toBe(30);
    expect(after.stock).toBe(after.ledger);
  });
});