import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'counts-test-pass';
const run = Date.now(); // unique names for every test run

let companyId: string;
let otherCompanyId: string;
let storeId: string;
let batchId: string;
const token: Record<string, string> = {};

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Counts Test ${run}` } });
  companyId = company.id;
  const store = await prisma.site.create({ data: { companyId, code: 'S01', name: 'Store 1', type: 'STORE' } });
  storeId = store.id;

  // One person for each role we test
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const roles = ['STORE_STAFF', 'STORE_MANAGER', 'WAREHOUSE_MANAGER', 'VIEWER'] as const;
  for (const role of roles) {
    const email = `count-${role.toLowerCase()}-${run}@test.local`;
    await prisma.staff.create({ data: { companyId, name: role, email, passwordHash, role } });
    const login = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
    token[role] = login.body.token;
  }
  const actor = await prisma.staff.findFirstOrThrow({ where: { companyId, role: 'WAREHOUSE_MANAGER' } });

  // 100 units of one batch at the store
  const item = await prisma.item.create({ data: { companyId, code: 'CNT1', name: 'Count 500mg' } });
  const batch = await prisma.batch.create({ data: { itemId: item.id, batchNumber: 'K-01', expiry: new Date('2028-06-30') } });
  batchId = batch.id;
  await prisma.stockMovement.create({
    data: { companyId, siteId: storeId, batchId, type: 'OPENING', quantity: 100, actorId: actor.id },
  });

  const other = await prisma.company.create({ data: { name: `Counts Other ${run}` } });
  otherCompanyId = other.id;
});

afterAll(async () => {
  const ids = [companyId, otherCompanyId];
  await prisma.stockCountLine.deleteMany({ where: { count: { companyId: { in: ids } } } });
  await prisma.stockCount.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.batch.deleteMany({ where: { item: { companyId: { in: ids } } } });
  await prisma.item.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.staff.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.site.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

const as = (role: string) => ({ Authorization: `Bearer ${token[role]}` });

function count(countedQty: number, role = 'STORE_STAFF') {
  return request(app).post('/api/v1/counts').set(as(role)).send({ siteId: storeId, lines: [{ batchId, countedQty }] });
}

function decide(id: string, action: 'approve' | 'reject', role: string, reason?: string) {
  return request(app).post(`/api/v1/counts/${id}/${action}`).set(as(role)).send(reason ? { reason } : {});
}

async function stockNow() {
  const s = await prisma.stockMovement.aggregate({ where: { companyId, siteId: storeId, batchId }, _sum: { quantity: true } });
  return s._sum.quantity ?? 0;
}

describe('stock counts', () => {
  let bigCountId: string;

  it('saves a count as pending, and the counter does not see the system figure', async () => {
    const res = await count(95); // 5 missing
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.lines[0].countedQty).toBe(95);
    expect(res.body.lines[0].expectedQty).toBeUndefined(); // R24
    bigCountId = res.body.id;
    expect(await stockNow()).toBe(100); // nothing changes before approval
  });

  it('shows the system figure and difference to a manager', async () => {
    const res = await request(app).get(`/api/v1/counts/${bigCountId}`).set(as('STORE_MANAGER'));
    expect(res.body.lines[0]).toMatchObject({ expectedQty: 100, difference: -5 });
    expect(res.body.needsSeniorApproval).toBe(true);
  });

  it('a store manager cannot approve a large difference (rule 6)', async () => {
    const res = await decide(bigCountId, 'approve', 'STORE_MANAGER', 'Checked shelf');
    expect(res.status).toBe(403);
  });

  it('approval needs a reason', async () => {
    expect((await decide(bigCountId, 'approve', 'WAREHOUSE_MANAGER')).status).toBe(400);
  });

  it('the warehouse manager approves: the difference becomes an adjustment', async () => {
    const res = await decide(bigCountId, 'approve', 'WAREHOUSE_MANAGER', 'Broken strips found');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('APPROVED');
    expect(await stockNow()).toBe(95);
    const adj = await prisma.stockMovement.findFirst({ where: { companyId, type: 'ADJUSTMENT' } });
    expect(adj?.quantity).toBe(-5);
    expect(adj?.reason).toContain('Broken strips found');
  });

  it('cannot be approved twice', async () => {
    const res = await decide(bigCountId, 'approve', 'WAREHOUSE_MANAGER', 'Again');
    expect(res.status).toBe(409);
    expect(await stockNow()).toBe(95);
  });

  it('a store manager can approve a small difference', async () => {
    const res = await count(94); // 1 missing out of 95 = small
    const ok = await decide(res.body.id, 'approve', 'STORE_MANAGER', 'One strip damaged');
    expect(ok.status).toBe(200);
    expect(await stockNow()).toBe(94);
  });

  it('a count with no difference is approved at once', async () => {
    const res = await count(94);
    expect(res.body.status).toBe('APPROVED');
    expect(await stockNow()).toBe(94);
  });

  it('a rejected count changes nothing', async () => {
    const res = await count(80);
    const rej = await decide(res.body.id, 'reject', 'WAREHOUSE_MANAGER', 'Count again tomorrow');
    expect(rej.body.status).toBe('REJECTED');
    expect(await stockNow()).toBe(94);
  });

  it('a viewer cannot count, and another company cannot see the count', async () => {
    expect((await count(90, 'VIEWER')).status).toBe(403);
    const otherStaff = await prisma.staff.create({
      data: {
        companyId: otherCompanyId, name: 'Other', email: `count-other-${run}@test.local`,
        passwordHash: await bcrypt.hash(PASSWORD, 4), role: 'ADMIN',
      },
    });
    const login = await request(app).post('/api/v1/auth/login').send({ email: otherStaff.email, password: PASSWORD });
    const res = await request(app).get(`/api/v1/counts/${bigCountId}`).set('Authorization', `Bearer ${login.body.token}`);
    expect(res.status).toBe(404);
  });
});
