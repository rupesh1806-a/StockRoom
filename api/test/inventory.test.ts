import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'inventory-test-pass';
const run = Date.now(); // unique names for every test run
const DAY = 24 * 60 * 60 * 1000;

let companyId: string;
let otherCompanyId: string;
let storeId: string;
let soonExpiry: Date;
let laterExpiry: Date;
let token: string;

beforeAll(async () => {
  // Company with a warehouse and a store
  const company = await prisma.company.create({ data: { name: `Inventory Test ${run}` } });
  companyId = company.id;
  const wh = await prisma.site.create({
    data: { companyId, code: 'WH', name: 'Warehouse', type: 'WAREHOUSE' },
  });
  const store = await prisma.site.create({
    data: { companyId, code: 'S01', name: 'Store 1', type: 'STORE' },
  });
  storeId = store.id;
  const staff = await prisma.staff.create({
    data: {
      companyId,
      name: 'Viewer',
      email: `inventory-${run}@test.local`,
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      role: 'ADMIN',
    },
  });

  // Medicine A: 10 at the warehouse (expires in 30 days) + 5 at the store (expires in 400 days)
  // Medicine B: no stock at all
  const a = await prisma.item.create({ data: { companyId, code: 'AAA', name: 'Alpha 10mg' } });
  await prisma.item.create({ data: { companyId, code: 'BBB', name: 'Beta 20mg' } });
  soonExpiry = new Date(Date.now() + 30 * DAY);
  laterExpiry = new Date(Date.now() + 400 * DAY);
  const a1 = await prisma.batch.create({ data: { itemId: a.id, batchNumber: 'A1', expiry: soonExpiry } });
  const a2 = await prisma.batch.create({ data: { itemId: a.id, batchNumber: 'A2', expiry: laterExpiry } });
  await prisma.stockMovement.createMany({
    data: [
      { companyId, siteId: wh.id, batchId: a1.id, type: 'OPENING', quantity: 10, actorId: staff.id },
      { companyId, siteId: store.id, batchId: a2.id, type: 'OPENING', quantity: 5, actorId: staff.id },
    ],
  });

  // Another company's medicine must never show up
  const other = await prisma.company.create({ data: { name: `Inventory Other ${run}` } });
  otherCompanyId = other.id;
  await prisma.item.create({ data: { companyId: other.id, code: 'ZZZ', name: 'Alpha secret' } });

  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: staff.email, password: PASSWORD });
  token = login.body.token;
});

afterAll(async () => {
  const ids = [companyId, otherCompanyId];
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.batch.deleteMany({ where: { item: { companyId: { in: ids } } } });
  await prisma.item.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.staff.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.site.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

const get = (query: string) =>
  request(app).get(`/api/v1/inventory${query}`).set('Authorization', `Bearer ${token}`);

describe('inventory list', () => {
  it('lists every medicine of the company with total stock and nearest expiry', async () => {
    const res = await get('');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    const alpha = res.body.rows.find((r: { code: string }) => r.code === 'AAA');
    expect(alpha.stock).toBe(15);
    expect(new Date(alpha.nearestExpiry).getTime()).toBe(soonExpiry.getTime());
    expect(alpha.expiringSoon).toBe(true);
    expect(res.body.summary).toMatchObject({ medicines: 2, outOfStock: 1, expiringSoon: 1 });
  });

  it('never shows another company’s medicines', async () => {
    const res = await get('?search=Alpha');
    expect(res.body.rows.map((r: { code: string }) => r.code)).toEqual(['AAA']);
  });

  it('pages through the list', async () => {
    const res = await get('?pageSize=1&page=2');
    expect(res.body.total).toBe(2);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0].code).toBe('BBB');
  });

  it('shows one site only when a site is chosen', async () => {
    const res = await get(`?siteId=${storeId}&search=Alpha`);
    expect(res.body.rows[0].stock).toBe(5);
    expect(new Date(res.body.rows[0].nearestExpiry).getTime()).toBe(laterExpiry.getTime());
  });

  it('filters out-of-stock and expiring medicines', async () => {
    const out = await get('?filter=out');
    expect(out.body.rows.map((r: { code: string }) => r.code)).toEqual(['BBB']);
    const expiring = await get('?filter=expiring');
    expect(expiring.body.rows.map((r: { code: string }) => r.code)).toEqual(['AAA']);
  });

  it('needs a login', async () => {
    const res = await request(app).get('/api/v1/inventory');
    expect(res.status).toBe(401);
  });
});