import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'near-expiry-test-pass';
const run = Date.now(); // unique names for every test run
const DAY = 24 * 60 * 60 * 1000;

let companyId: string;
let storeId: string;
let token: string;

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Near Expiry Test ${run}` } });
  companyId = company.id;
  const store = await prisma.site.create({ data: { companyId, code: 'S01', name: 'Store 1', type: 'STORE' } });
  const wh = await prisma.site.create({ data: { companyId, code: 'WH', name: 'Warehouse', type: 'WAREHOUSE' } });
  storeId = store.id;
  const staff = await prisma.staff.create({
    data: { companyId, name: 'Admin', email: `near-${run}@test.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), role: 'ADMIN' },
  });
  const item = await prisma.item.create({ data: { companyId, code: 'NE1', name: 'Near 5mg' } });

  // 4 batches: expired, expiring in 20 days, in 90 days (not near), and in 10 days but with 0 stock
  const add = async (batchNumber: string, days: number, siteId: string, quantity: number) => {
    const b = await prisma.batch.create({ data: { itemId: item.id, batchNumber, expiry: new Date(Date.now() + days * DAY) } });
    await prisma.stockMovement.create({ data: { companyId, siteId, batchId: b.id, type: 'OPENING', quantity, actorId: staff.id } });
  };
  await add('OLD', -5, store.id, 4);
  await add('SOON', 20, wh.id, 30);
  await add('LATER', 90, store.id, 50);
  await add('EMPTY', 10, store.id, 0);

  const login = await request(app).post('/api/v1/auth/login').send({ email: staff.email, password: PASSWORD });
  token = login.body.token;
});

afterAll(async () => {
  await prisma.stockMovement.deleteMany({ where: { companyId } });
  await prisma.batch.deleteMany({ where: { item: { companyId } } });
  await prisma.item.deleteMany({ where: { companyId } });
  await prisma.staff.deleteMany({ where: { companyId } });
  await prisma.site.deleteMany({ where: { companyId } });
  await prisma.company.deleteMany({ where: { id: companyId } });
  await prisma.$disconnect();
});

const get = (q = '') => request(app).get(`/api/v1/inventory/near-expiry${q}`).set('Authorization', `Bearer ${token}`);

describe('near-expiry return list', () => {
  it('lists batches with stock that expire within 60 days, expired first', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.rows.map((r: { batchNumber: string }) => r.batchNumber)).toEqual(['OLD', 'SOON']);
    expect(res.body.rows[0]).toMatchObject({ expired: true, quantity: 4, site: 'S01' });
  });

  it('shows one site only when a site is chosen', async () => {
    const res = await get(`?siteId=${storeId}`);
    expect(res.body.rows.map((r: { batchNumber: string }) => r.batchNumber)).toEqual(['OLD']);
  });
});
