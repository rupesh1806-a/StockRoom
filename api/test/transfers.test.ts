import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'transfer-test-pass';
const run = Date.now(); // unique names for every test run

let companyId: string;
let warehouseId: string;
let storeId: string;
let itemId: string;
let batchId: string;
let token: string;

beforeAll(async () => {
  // A company with a warehouse (100 units) and a store (0 units)
  const company = await prisma.company.create({ data: { name: `Transfer Test ${run}` } });
  companyId = company.id;
  const wh = await prisma.site.create({
    data: { companyId, code: 'WH', name: 'Warehouse', type: 'WAREHOUSE' },
  });
  const store = await prisma.site.create({
    data: { companyId, code: 'S01', name: 'Store 1', type: 'STORE' },
  });
  warehouseId = wh.id;
  storeId = store.id;
  const staff = await prisma.staff.create({
    data: {
      companyId,
      name: 'Mover',
      email: `mover-${run}@test.local`,
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      role: 'WAREHOUSE_MANAGER',
    },
  });
  const item = await prisma.item.create({
    data: { companyId, code: 'CETR10', name: 'Cetirizine 10mg' },
  });
  itemId = item.id;
  const batch = await prisma.batch.create({
    data: { itemId, batchNumber: 'C-01', expiry: new Date('2027-09-30') },
  });
  batchId = batch.id;
  await prisma.stockMovement.create({
    data: {
      companyId, siteId: wh.id, batchId, type: 'OPENING', quantity: 100, actorId: staff.id,
    },
  });

  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: staff.email, password: PASSWORD });
  token = login.body.token;
});

afterAll(async () => {
  await prisma.transferLine.deleteMany({ where: { transfer: { companyId } } });
  await prisma.transfer.deleteMany({ where: { companyId } });
  await prisma.stockMovement.deleteMany({ where: { companyId } });
  await prisma.batch.deleteMany({ where: { item: { companyId } } });
  await prisma.item.deleteMany({ where: { companyId } });
  await prisma.staff.deleteMany({ where: { companyId } });
  await prisma.site.deleteMany({ where: { companyId } });
  await prisma.company.deleteMany({ where: { id: companyId } });
  await prisma.$disconnect();
});

const auth = () => ({ Authorization: `Bearer ${token}` });

function createTransfer(quantity: number) {
  return request(app)
    .post('/api/v1/transfers')
    .set(auth())
    .send({ fromSiteId: warehouseId, toSiteId: storeId, lines: [{ batchId, quantity }] });
}

function getStock() {
  return request(app).get(`/api/v1/stock?productId=${itemId}`).set(auth());
}

describe('transfers: draft → dispatched → received', () => {
  let transferId: string;

  it('a new transfer starts as DRAFT with nothing in transit', async () => {
    const res = await createTransfer(30);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('DRAFT');
    expect(res.body.inTransit).toBe(0);
    transferId = res.body.id;
  });

  it('receiving a transfer that was never dispatched is rejected', async () => {
    const res = await request(app).post(`/api/v1/transfers/${transferId}/receive`).set(auth());
    expect(res.status).toBe(409);
  });

  it('dispatch: stock leaves the warehouse and 30 is shown in transit', async () => {
    const res = await request(app).post(`/api/v1/transfers/${transferId}/dispatch`).set(auth());
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('DISPATCHED');
    expect(res.body.inTransit).toBe(30);

    const stock = await getStock();
    expect(stock.body.total).toBe(70); // 100 − 30 left the warehouse
    expect(stock.body.inTransit).toBe(30);
  });

  it('dispatching the same transfer twice is rejected', async () => {
    const res = await request(app).post(`/api/v1/transfers/${transferId}/dispatch`).set(auth());
    expect(res.status).toBe(409);
  });

  it('receive: in transit goes down by 30 and the store gets 30', async () => {
    const res = await request(app).post(`/api/v1/transfers/${transferId}/receive`).set(auth());
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('RECEIVED');
    expect(res.body.inTransit).toBe(0);

    const stock = await getStock();
    expect(stock.body.inTransit).toBe(0);
    expect(stock.body.total).toBe(100); // 70 in warehouse + 30 in store
  });

  it('receiving the same transfer twice is rejected', async () => {
    const res = await request(app).post(`/api/v1/transfers/${transferId}/receive`).set(auth());
    expect(res.status).toBe(409);
  });

  it('cannot dispatch more than the warehouse has', async () => {
    const created = await createTransfer(1000);
    const res = await request(app)
      .post(`/api/v1/transfers/${created.body.id}/dispatch`)
      .set(auth());
    expect(res.status).toBe(409);
  });
});