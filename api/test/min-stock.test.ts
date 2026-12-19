import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'min-stock-test-pass';
const run = Date.now(); // unique names for every test run

let companyId: string;
let otherCompanyId: string;
let itemId: string;
let otherItemId: string;
let adminToken: string;
let staffToken: string;

async function login(email: string) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return res.body.token as string;
}

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Min Stock Test ${run}` } });
  companyId = company.id;
  const store = await prisma.site.create({
    data: { companyId, code: 'S01', name: 'Store 1', type: 'STORE' },
  });
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const admin = await prisma.staff.create({
    data: { companyId, name: 'Admin', email: `min-admin-${run}@test.local`, passwordHash, role: 'ADMIN' },
  });
  await prisma.staff.create({
    data: { companyId, name: 'Staff', email: `min-staff-${run}@test.local`, passwordHash, role: 'STORE_STAFF' },
  });

  // One medicine with 15 units in stock
  const item = await prisma.item.create({ data: { companyId, code: 'MIN1', name: 'Minimum 10mg' } });
  itemId = item.id;
  const batch = await prisma.batch.create({
    data: { itemId, batchNumber: 'M-01', expiry: new Date('2028-12-31') },
  });
  await prisma.stockMovement.create({
    data: { companyId, siteId: store.id, batchId: batch.id, type: 'OPENING', quantity: 15, actorId: admin.id },
  });

  // Another company's medicine
  const other = await prisma.company.create({ data: { name: `Min Stock Other ${run}` } });
  otherCompanyId = other.id;
  otherItemId = (await prisma.item.create({ data: { companyId: other.id, code: 'OTH', name: 'Other' } })).id;

  adminToken = await login(admin.email);
  staffToken = await login(`min-staff-${run}@test.local`);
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

function setMin(id: string, minStock: unknown, token = adminToken) {
  return request(app)
    .patch(`/api/v1/products/${id}/min-stock`)
    .set('Authorization', `Bearer ${token}`)
    .send({ minStock });
}

function inventory(query = '') {
  return request(app).get(`/api/v1/inventory${query}`).set('Authorization', `Bearer ${adminToken}`);
}

describe('minimum stock per medicine', () => {
  it('is not low stock when no minimum is set', async () => {
    const res = await inventory();
    expect(res.body.rows[0].minStock).toBeNull();
    expect(res.body.rows[0].lowStock).toBe(false);
  });

  it('shows low stock when stock is below the minimum', async () => {
    expect((await setMin(itemId, 20)).status).toBe(200);
    const res = await inventory();
    expect(res.body.rows[0]).toMatchObject({ stock: 15, minStock: 20, lowStock: true });
    expect(res.body.summary.lowStock).toBe(1);
    const low = await inventory('?filter=low');
    expect(low.body.rows.map((r: { code: string }) => r.code)).toEqual(['MIN1']);
  });

  it('is not low stock when stock reaches the minimum', async () => {
    await setMin(itemId, 15);
    const res = await inventory();
    expect(res.body.rows[0].lowStock).toBe(false);
  });

  it('can be cleared with null', async () => {
    expect((await setMin(itemId, null)).status).toBe(200);
    const res = await inventory();
    expect(res.body.rows[0].minStock).toBeNull();
  });

  it('refuses a negative or broken value', async () => {
    expect((await setMin(itemId, -5)).status).toBe(400);
    expect((await setMin(itemId, 'ten')).status).toBe(400);
  });

  it('cannot change another company’s medicine', async () => {
    expect((await setMin(otherItemId, 10)).status).toBe(404);
  });

  it('store staff are not allowed to change it', async () => {
    expect((await setMin(itemId, 10, staffToken)).status).toBe(403);
  });
});