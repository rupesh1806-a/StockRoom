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
let staffToken: string; // counter staff at S02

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

  const counter = await prisma.staff.create({
    data: { companyId, siteId: s02.id, name: 'Counter Staff', email: `rs-${run}@test.local`, passwordHash: hash, role: 'STORE_STAFF' },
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
  staffToken = (await request(app).post('/api/v1/auth/login').send({ email: counter.email, password: PASSWORD })).body.token;

  // Before the recall: the S02 counter gives 5 units of R-01 to a customer (20 → 15)
  await request(app).post('/api/v1/issues').set({ Authorization: `Bearer ${staffToken}` }).send({ siteId: s02Id, itemId, quantity: 5 });

  // Before the recall: 30 units of R-01 leave the warehouse for S01 (on the van)
  const t = await request(app)
    .post('/api/v1/transfers')
    .set(auth())
    .send({ fromSiteId: whId, toSiteId: s01Id, lines: [{ batchId: recalledId, quantity: 30 }] });
  vanTransferId = t.body.id;
  await request(app).post(`/api/v1/transfers/${vanTransferId}/dispatch`).set(auth());
});

afterAll(async () => {
  await prisma.recallBlock.deleteMany({ where: { companyId } });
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
      { siteId: s02Id, site: 'S02', quantity: 15 },
      { siteId: whId, site: 'WH', quantity: 70 },
    ]);
    expect(res.body.inTransit).toEqual([{ from: 'WH', to: 'S01', quantity: 30 }]);
    expect(res.body.total).toBe(115);
    // The customer issue made before the recall is listed, so the store can follow up
    expect(res.body.customerIssues).toEqual([
      expect.objectContaining({ site: 'S02', quantity: 5, issuedBy: 'Counter Staff', patientMissing: false }),
    ]);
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

  it('the counter cannot issue the recalled batch, and the attempt is logged', async () => {
    // S02 holds only R-01, so nothing can be issued there
    const blocked = await request(app)
      .post('/api/v1/issues')
      .set({ Authorization: `Bearer ${staffToken}` })
      .send({ siteId: s02Id, itemId, quantity: 2 });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toContain('recalled');
    const log = await prisma.recallBlock.findMany({ where: { batchId: recalledId, action: 'ISSUE' }, include: { staff: true } });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ siteId: s02Id, quantity: 2 });
    expect(log[0].staff.name).toBe('Counter Staff');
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

  it('counter staff cannot return the transfer from the van', async () => {
    const res = await request(app)
      .post(`/api/v1/transfers/${vanTransferId}/return`)
      .set({ Authorization: `Bearer ${staffToken}` });
    expect(res.status).toBe(403);
  });

  it('a manager returns the recalled stock on the van to the warehouse; who and when are saved', async () => {
    const res = await request(app).post(`/api/v1/transfers/${vanTransferId}/return`).set(auth());
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('RETURNED');
    const t = await prisma.transfer.findUniqueOrThrow({ where: { id: vanTransferId }, include: { returnedBy: true } });
    expect(t.returnedBy?.name).toBe('Manager');
    expect(t.returnedAt).toBeInstanceOf(Date);
    // Nothing on the van any more; the 30 units are back at WH (still recalled)
    const list = await request(app).get('/api/v1/recalls').set(auth());
    expect(list.body[0].inTransit).toEqual([]);
    expect(list.body[0].atSites).toContainEqual({ siteId: whId, site: 'WH', quantity: 100 });
    // It cannot be returned twice
    const again = await request(app).post(`/api/v1/transfers/${vanTransferId}/return`).set(auth());
    expect(again.status).toBe(409);
  });

  it('a transfer without a recalled batch cannot be returned', async () => {
    const t = await request(app)
      .post('/api/v1/transfers')
      .set(auth())
      .send({ fromSiteId: whId, toSiteId: s01Id, lines: [{ batchId: goodId, quantity: 1 }] });
    await request(app).post(`/api/v1/transfers/${t.body.id}/dispatch`).set(auth());
    const res = await request(app).post(`/api/v1/transfers/${t.body.id}/return`).set(auth());
    expect(res.status).toBe(409);
  });

  it('the recall list shows every blocked attempt with who, where and what', async () => {
    const res = await request(app).get('/api/v1/recalls').set(auth());
    const actions = res.body[0].blockedAttempts.map((b: { action: string }) => b.action).sort();
    expect(actions).toEqual(['DISPATCH', 'ISSUE', 'RECEIVE', 'TRANSFER']);
    expect(res.body[0].blockedAttempts).toContainEqual(
      expect.objectContaining({ action: 'ISSUE', site: 'S02', staff: 'Counter Staff', role: 'STORE_STAFF', quantity: 2 }),
    );
  });

  it('counter staff cannot send recalled stock to the warehouse', async () => {
    const res = await request(app)
      .post('/api/v1/transfers')
      .set({ Authorization: `Bearer ${staffToken}` })
      .send({ fromSiteId: s02Id, toSiteId: whId, recallReturn: true, lines: [{ batchId: recalledId, quantity: 15 }] });
    expect(res.status).toBe(403);
  });

  it('recalled stock can be sent only to the warehouse, and only a recalled batch', async () => {
    const toStore = await request(app)
      .post('/api/v1/transfers')
      .set(auth())
      .send({ fromSiteId: s02Id, toSiteId: s01Id, recallReturn: true, lines: [{ batchId: recalledId, quantity: 15 }] });
    expect(toStore.status).toBe(400);
    const notRecalled = await request(app)
      .post('/api/v1/transfers')
      .set(auth())
      .send({ fromSiteId: whId, toSiteId: s02Id, lines: [{ batchId: goodId, quantity: 1 }] });
    expect(notRecalled.status).toBe(201); // a normal transfer of a good batch still works
    const wrongBatch = await request(app)
      .post('/api/v1/transfers')
      .set(auth())
      .send({ fromSiteId: s02Id, toSiteId: whId, recallReturn: true, lines: [{ batchId: goodId, quantity: 1 }] });
    expect(wrongBatch.status).toBe(409);
  });

  it('a store sends its recalled stock to the warehouse; who did each step and when is saved', async () => {
    const created = await request(app)
      .post('/api/v1/transfers')
      .set(auth())
      .send({ fromSiteId: s02Id, toSiteId: whId, recallReturn: true, lines: [{ batchId: recalledId, quantity: 15 }] });
    expect(created.status).toBe(201);
    expect(created.body.recallReturn).toBe(true);
    // Counter staff cannot dispatch it
    const staffDispatch = await request(app)
      .post(`/api/v1/transfers/${created.body.id}/dispatch`)
      .set({ Authorization: `Bearer ${staffToken}` });
    expect(staffDispatch.status).toBe(403);
    expect((await request(app).post(`/api/v1/transfers/${created.body.id}/dispatch`).set(auth())).status).toBe(200);
    // It cannot be sent back to the store with Return to sender
    expect((await request(app).post(`/api/v1/transfers/${created.body.id}/return`).set(auth())).status).toBe(409);
    expect((await request(app).post(`/api/v1/transfers/${created.body.id}/receive`).set(auth())).status).toBe(200);

    const t = await prisma.transfer.findUniqueOrThrow({
      where: { id: created.body.id },
      include: { createdBy: true, dispatchedBy: true, receivedBy: true },
    });
    expect([t.createdBy?.name, t.dispatchedBy?.name, t.receivedBy?.name]).toEqual(['Manager', 'Manager', 'Manager']);
    expect(t.dispatchedAt).toBeInstanceOf(Date);
    expect(t.receivedAt).toBeInstanceOf(Date);

    // The store is empty of the recalled batch; it is all at the warehouse, still blocked
    const list = await request(app).get('/api/v1/recalls').set(auth());
    expect(list.body[0].atSites).toEqual([{ siteId: whId, site: 'WH', quantity: 115 }]);
    const issue = await request(app).post('/api/v1/issues').set(auth()).send({ siteId: whId, itemId, quantity: 50 });
    expect(issue.body.lines?.some((l: { batchId: string }) => l.batchId === recalledId) ?? false).toBe(false);
  });
});
