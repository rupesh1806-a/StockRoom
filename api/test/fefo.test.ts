import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'fefo-test-pass';
const run = Date.now(); // unique names for every test run

let companyId: string;
let warehouseId: string;
let storeId: string;
let itemId: string;
let expiredId: string; // expired batch, 50 units
let earlyId: string; // expires first, 10 units
let lateId: string; // expires later, 100 units
let token: string;

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `FEFO Test ${run}` } });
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
      name: 'Picker',
      email: `picker-${run}@test.local`,
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      role: 'WAREHOUSE_MANAGER',
    },
  });
  const item = await prisma.item.create({
    data: { companyId, code: 'PANT40', name: 'Pantoprazole 40mg' },
  });
  itemId = item.id;

  // Three batches of the same medicine at the warehouse
  const add = async (batchNumber: string, expiry: string, quantity: number) => {
    const batch = await prisma.batch.create({
      data: { itemId, batchNumber, expiry: new Date(expiry) },
    });
    await prisma.stockMovement.create({
      data: { companyId, siteId: wh.id, batchId: batch.id, type: 'OPENING', quantity, actorId: staff.id },
    });
    return batch.id;
  };
  expiredId = await add('P-OLD', '2025-01-31', 50);
  lateId = await add('P-LATE', '2028-06-30', 100);
  earlyId = await add('P-EARLY', '2027-03-31', 10);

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

// Transfer by item only: the system picks the batches
function transferItem(quantity: number) {
  return request(app)
    .post('/api/v1/transfers')
    .set(auth())
    .send({ fromSiteId: warehouseId, toSiteId: storeId, lines: [{ itemId, quantity }] });
}

describe('FEFO batch pick and expired stock', () => {
  it('picks the batch that expires first', async () => {
    const res = await transferItem(5);
    expect(res.status).toBe(201);
    expect(res.body.lines).toHaveLength(1);
    expect(res.body.lines[0].batchId).toBe(earlyId);
    expect(res.body.lines[0].quantity).toBe(5);
  });

  it('splits across batches when the first one is not enough', async () => {
    const res = await transferItem(30);
    expect(res.status).toBe(201);
    const lines = res.body.lines.map((l: { batchId: string; quantity: number }) => [l.batchId, l.quantity]);
    expect(lines).toEqual(
      expect.arrayContaining([
        [earlyId, 10],
        [lateId, 20],
      ]),
    );
    expect(lines).toHaveLength(2);
  });

  it('never picks the expired batch', async () => {
    // Usable stock is 10 + 100 = 110. The 50 expired units do not count.
    const res = await transferItem(111);
    expect(res.status).toBe(409);
    expect(res.body.available).toBe(110);
  });

  it('refuses a hand-picked expired batch', async () => {
    const res = await request(app)
      .post('/api/v1/transfers')
      .set(auth())
      .send({ fromSiteId: warehouseId, toSiteId: storeId, lines: [{ batchId: expiredId, quantity: 1 }] });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/expired/);
  });

  it('refuses a line with both batchId and itemId', async () => {
    const res = await request(app)
      .post('/api/v1/transfers')
      .set(auth())
      .send({ fromSiteId: warehouseId, toSiteId: storeId, lines: [{ batchId: lateId, itemId, quantity: 1 }] });
    expect(res.status).toBe(400);
  });

  it('blocks dispatch if a batch expired after the draft was made', async () => {
    const draft = await transferItem(1); // picks P-EARLY
    expect(draft.status).toBe(201);
    // Pretend time passed: P-EARLY is now expired
    await prisma.batch.update({ where: { id: earlyId }, data: { expiry: new Date('2025-06-30') } });

    const res = await request(app)
      .post(`/api/v1/transfers/${draft.body.id}/dispatch`)
      .set(auth());
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/expired/);

    // Nothing left the warehouse
    const moved = await prisma.stockMovement.count({ where: { companyId, type: 'TRANSFER_OUT' } });
    expect(moved).toBe(0);
  });
});