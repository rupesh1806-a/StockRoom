import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'tenant-test-pass';
const run = Date.now(); // unique names for every test run

// Creates a company with 1 site, 1 user, 1 item and 100 units of stock
async function makeCompany(label: string) {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const company = await prisma.company.create({ data: { name: `Tenant Test ${label} ${run}` } });
  const site = await prisma.site.create({
    data: { companyId: company.id, code: 'WH', name: 'Warehouse', type: 'WAREHOUSE' },
  });
  const staff = await prisma.staff.create({
    data: {
      companyId: company.id,
      name: `User ${label}`,
      email: `user-${label.toLowerCase()}-${run}@test.local`,
      passwordHash,
      role: 'ADMIN',
    },
  });
  const item = await prisma.item.create({
    data: { companyId: company.id, code: 'ITEM1', name: `Item of company ${label}` },
  });
  const batch = await prisma.batch.create({
    data: { itemId: item.id, batchNumber: 'B1', expiry: new Date('2027-12-31') },
  });
  await prisma.stockMovement.create({
    data: {
      companyId: company.id, siteId: site.id, batchId: batch.id,
      type: 'OPENING', quantity: 100, actorId: staff.id,
    },
  });
  return { company, staff, item };
}

let a: Awaited<ReturnType<typeof makeCompany>>;
let b: Awaited<ReturnType<typeof makeCompany>>;
let tokenA: string;

beforeAll(async () => {
  a = await makeCompany('A');
  b = await makeCompany('B');
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: a.staff.email, password: PASSWORD });
  tokenA = res.body.token;
});

afterAll(async () => {
  const ids = [a.company.id, b.company.id];
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.batch.deleteMany({ where: { item: { companyId: { in: ids } } } });
  await prisma.item.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.staff.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.site.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe('tenant isolation: company A cannot see company B', () => {
  it('user A can read their own stock', async () => {
    const res = await request(app)
      .get(`/api/v1/stock?productId=${a.item.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(100);
  });

  it("user A gets 404 for company B's stock", async () => {
    const res = await request(app)
      .get(`/api/v1/stock?productId=${b.item.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(res.status).toBe(404);
    expect(res.body.total).toBeUndefined();
  });

  it("user A's product search never shows company B's item", async () => {
    const res = await request(app)
      .get('/api/v1/products?search=Item of company')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    const ids = res.body.map((i: { id: string }) => i.id);
    expect(ids).toContain(a.item.id);
    expect(ids).not.toContain(b.item.id);
  });

  it('no login means no stock', async () => {
    const res = await request(app).get(`/api/v1/stock?productId=${a.item.id}`);
    expect(res.status).toBe(401);
  });
});