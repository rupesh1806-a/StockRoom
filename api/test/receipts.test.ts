import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'receipt-test-pass';
const run = Date.now(); // unique names for every test run

let companyId: string;
let itemId: string;
let poId: string;
let lineId: string;
let token: string;

beforeAll(async () => {
  // A company with 1 warehouse, 1 user and 1 item (no stock yet)
  const company = await prisma.company.create({ data: { name: `Receipt Test ${run}` } });
  companyId = company.id;
  const site = await prisma.site.create({
    data: { companyId, code: 'WH', name: 'Warehouse', type: 'WAREHOUSE' },
  });
  const staff = await prisma.staff.create({
    data: {
      companyId,
      name: 'Receiver',
      email: `receiver-${run}@test.local`,
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      role: 'WAREHOUSE_MANAGER',
    },
  });
  const item = await prisma.item.create({
    data: { companyId, code: 'PARA500', name: 'Paracetamol 500mg' },
  });
  itemId = item.id;

  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: staff.email, password: PASSWORD });
  token = login.body.token;

  // Purchase order: 5 units of Paracetamol
  const po = await request(app)
    .post('/api/v1/purchase-orders')
    .set('Authorization', `Bearer ${token}`)
    .send({
      poNumber: `PO-${run}`,
      siteId: site.id,
      supplierName: 'Test Supplier',
      lines: [{ itemId, orderedQty: 5 }],
    });
  poId = po.body.id;
  lineId = po.body.lines[0].id;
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

function receive(quantity: number) {
  return request(app)
    .post('/api/v1/receipts')
    .set('Authorization', `Bearer ${token}`)
    .send({ poLineId: lineId, quantity, batchNumber: 'B-001', expiry: '2027-06-30' });
}

describe('receiving against a purchase order', () => {
  it('part receipt: receiving 3 of 5 saves and leaves 2 open', async () => {
    const res = await receive(3);
    expect(res.status).toBe(201);
    expect(res.body.receivedQty).toBe(3);
    expect(res.body.openQty).toBe(2);

    // The order itself shows 2 still open
    const po = await request(app)
      .get(`/api/v1/purchase-orders/${poId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(po.body.lines[0].openQty).toBe(2);

    // Stock went up by 3 through the ledger
    const stock = await request(app)
      .get(`/api/v1/stock?productId=${itemId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(stock.body.total).toBe(3);
  });

  it('over-receipt: 3 more (3 + 3 > 5) is rejected and nothing changes', async () => {
    const res = await receive(3);
    expect(res.status).toBe(409);
    expect(res.body.openQty).toBe(2);

    const stock = await request(app)
      .get(`/api/v1/stock?productId=${itemId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(stock.body.total).toBe(3);
  });

  it('batch number and expiry are required', async () => {
    const res = await request(app)
      .post('/api/v1/receipts')
      .set('Authorization', `Bearer ${token}`)
      .send({ poLineId: lineId, quantity: 1 });
    expect(res.status).toBe(400);
  });

  it('receiving the last 2 closes the line (0 open)', async () => {
    const res = await receive(2);
    expect(res.status).toBe(201);
    expect(res.body.openQty).toBe(0);
  });
});