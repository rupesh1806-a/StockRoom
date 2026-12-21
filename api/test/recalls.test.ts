import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'recall-test-pass';
const run = Date.now(); // unique names for every test run

let companyId: string;
let whId: string;
let s01Id: string;
let s02Id: string;
let itemId: string;
let recalledId: string; // batch R-01 (will be recalled)
let goodId: string; // batch R-02 (stays fine)
let vanTransferId: string; // R-01 on the van from WH to S01
let token: string; // warehouse manager
let viewerToken: string;

beforeAll(async () => {
  // Warehouse + 2 stores. R-01: 100 at WH, 20 at S02. R-02: 50 at WH.
  const company = await prisma.company.create({ data: { name: `Recall Test ${run}` } });
  companyId = company.id;
  const wh = await prisma.site.create({ data: { companyId, code: 'WH', name: 'Warehouse', type: 'WAREHOUSE' } });
  const s01 = await prisma.site.create({ data: { companyId, code: 'S01', name: 'Store 1', type: 'STORE' } });
  const s02 = await prisma.site.create({ data: { companyId, code: 'S02', name: 'Store 2', type: 'STORE' } });
  [whId, s01Id, s02Id] = [wh.id, s01.id, s02.id];

  const hash = await bcrypt.hash(PASSWORD, 4);
  const manager = await prisma.staff.create({
    data: { companyId, name: 'Manager', email: `rm-${run}@test.local`, passwordHash: hash, role: 'WAREHOUSE_MANAGER' },
  });
  const viewer = await prisma.staff.create({
    data: { companyId, name: 'Viewer', email: `rv-${run}@test.local`, passwordHash: hash, role: 'VIEWER' },
  });

  const item = await prisma.item.create({ data: { companyId, code: 'PANT40', name: 'Pantoprazole 40mg' } });
  itemId = item.id;
  // R-01 expires first, so FEFO would pick it if it were not recalled
  const r1 = await prisma.batch.create({ data: { itemId, batchNumber: 'R-01', expiry: new Date('2028-01-31') } });
  const r2 = await prisma.batch.create({ data: { itemId, batchNumber: 'R-02', expiry: new Date('2028-12-31') } });
  [recalledId, goodId] = [r1.id, r2.id];
  await prisma.stockMovement.createMany({
    data: [
      { companyId, siteId: wh.id, batchId: r1.id, type: 'OPENING', quantity: 100, actorId: manager.id },
      { companyId, siteId: s02.id, batchId: r1.id, type: 'OPENING', quantity: 20, actorId: manager.id },
      { companyId, siteId: wh.id, batchId: r2.id, type: 'OPENING', quantity: 50, actorId: manager.id },
    ],
  });

  token = (await request(app).post('/api/v1/auth/login').send({ email: manager.email, password: PASSWORD })).body.token;
  viewerToken = (await request(app).post('/api/v1/auth/login').send({ email: viewer.email, password: PASSWORD })).body.token;

  // Before the recall: 30 units of R-01 leave the warehouse for S01 (on the van)
  const t = await request(app)
    .post('/api/v1/transfers')
    .set(auth())
    .send({ fromSiteId: whId, toSiteId: s01Id, lines: [{ batchId: recalledId, quantity: 30 }] });
  vanTransferId = t.body.id;
  await request(app).post(`/api/v1/transfers/${vanTransferId}/dispatch`).set(auth());
});

afterAll(async () => {
  await prisma.issueLine.deleteMany({ where: { issue: { companyId } } });
  await prisma.issue.deleteMany({ where: { companyId } });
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

function auth() {
  return { Authorization: `Bearer ${token}` };
}

describe('Batch recall', () => {
  it('a viewer cannot recall a batch', async () => {
    const res = await request(app)
      .post('/api/v1/recalls')
      .set({ Authorization: `Bearer ${viewerToken}` })
      .send({ batchNumber: 'R-01', reason: 'Supplier recall notice' });
    expect(res.status).toBe(403);
  });

  it('recall needs a reason', async () => {
    const res = await request(app).post('/api/v1/recalls').set(auth()).send({ batchNumber: 'R-01' });
    expect(res.status).toBe(400);
  });

  it('recalls the batch and shows every site holding it, warehouse included, and the stock on the van', async () => {
    const res = await request(app)
      .post('/api/v1/recalls')
      .set(auth())
      .send({ batchNumber: 'R-01', reason: 'Supplier recall notice' });
    expect(res.status).toBe(201);
    expect(res.body.atSites).toEqual([
      { siteId: s02Id, site: 'S02', quantity: 20 },
      { siteId: whId, site: 'WH', quantity: 70 },
    ]);
    expect(res.body.inTransit).toEqual([{ from: 'WH', to: 'S01', quantity: 30 }]);
    expect(res.body.total).toBe(120);
  });

  it('the same batch cannot be recalled twice', async () => {
    const res = await request(app).post('/api/v1/recalls').set(auth()).send({ batchNumber: 'R-01', reason: 'Again' });
    expect(res.status).toBe(409);
  });

  it('stock on the van is blocked on arrival and never enters the store', async () => {
    const res = await request(app).post(`/api/v1/transfers/${vanTransferId}/receive`).set(auth());
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('recalled');
    const t = await prisma.transfer.findUniqueOrThrow({ where: { id: vanTransferId } });
    expect(t.status).toBe('DISPATCHED');
    const atS01 = await prisma.stockMovement.count({ where: { siteId: s01Id } });
    expect(atS01).toBe(0);
  });

  it('the counter cannot issue the recalled batch', async () => {
    // S02 holds only R-01, so nothing can be issued there
    const blocked = await request(app).post('/api/v1/issues').set(auth()).send({ siteId: s02Id, itemId, quantity: 1 });
    expect(blocked.status).toBe(409);
    // At WH, FEFO skips R-01 (earlier expiry) and takes R-02
    const ok = await request(app).post('/api/v1/issues').set(auth()).send({ siteId: whId, itemId, quantity: 10 });
    expect(ok.status).toBe(201);
    expect(ok.body.lines).toEqual([expect.objectContaining({ batchId: goodId, quantity: 10 })]);
  });

  it('the recalled batch cannot be put on a new transfer', async () => {
    const res = await request(app)
      .post('/api/v1/transfers')
      .set(auth())
      .send({ fromSiteId: whId, toSiteId: s01Id, lines: [{ batchId: recalledId, quantity: 5 }] });
    expect(res.status).toBe(409);
  });

  it('a draft made before the recall cannot be dispatched', async () => {
    // Make a draft directly in the database (as if it was created before the recall)
    const draft = await prisma.transfer.create({
      data: { companyId, fromSiteId: whId, toSiteId: s02Id, lines: { create: [{ batchId: recalledId, quantity: 5 }] } },
    });
    const res = await request(app).post(`/api/v1/transfers/${draft.id}/dispatch`).set(auth());
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('recalled');
  });

  it('the recall list shows the batch with its sites', async () => {
    const res = await request(app).get('/api/v1/recalls').set(auth());
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ batchNumber: 'R-01', itemName: 'Pantoprazole 40mg', reason: 'Supplier recall notice' });
    expect(res.body[0].atSites.map((s: { site: string }) => s.site)).toEqual(['S02', 'WH']);
  });
});
