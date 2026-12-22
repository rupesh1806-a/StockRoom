import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const PASSWORD = 'issues-test-pass';
const run = Date.now(); // unique names for every test run

let companyId: string;
let otherCompanyId: string;
let storeId: string;
let store2Id: string;
let paraId: string; // normal item
let amoxId: string; // Schedule H item
let earlyBatch: string;
let lateBatch: string;
let otherItemId: string;
const token: Record<string, string> = {};

const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Issues Test ${run}` } });
  companyId = company.id;
  storeId = (await prisma.site.create({ data: { companyId, code: 'S01', name: 'Store 1', type: 'STORE' } })).id;
  store2Id = (await prisma.site.create({ data: { companyId, code: 'S02', name: 'Store 2', type: 'STORE' } })).id;

  // One person per role, all working at store S01
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  for (const role of ['STORE_STAFF', 'PHARMACIST', 'VIEWER', 'ADMIN'] as const) {
    const email = `issue-${role.toLowerCase()}-${run}@test.local`;
    await prisma.staff.create({ data: { companyId, siteId: storeId, name: role, email, passwordHash, role } });
    token[role] = (await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD })).body.token;
  }
  const actor = await prisma.staff.findFirstOrThrow({ where: { companyId, role: 'ADMIN' } });

  const para = await prisma.item.create({ data: { companyId, code: 'PARA', name: 'Para 500' } });
  paraId = para.id;
  const amox = await prisma.item.create({ data: { companyId, code: 'AMOX', name: 'Amox 500', scheduleH: true } });
  amoxId = amox.id;

  // Para at S01: an expired batch (50), an early batch (10) and a late batch (100)
  const expired = await prisma.batch.create({ data: { itemId: paraId, batchNumber: 'P-EXP', expiry: new Date(Date.now() - 5 * DAY) } });
  earlyBatch = (await prisma.batch.create({ data: { itemId: paraId, batchNumber: 'P-EARLY', expiry: new Date(Date.now() + 100 * DAY) } })).id;
  lateBatch = (await prisma.batch.create({ data: { itemId: paraId, batchNumber: 'P-LATE', expiry: new Date(Date.now() + 400 * DAY) } })).id;
  const amoxBatch = await prisma.batch.create({ data: { itemId: amoxId, batchNumber: 'A-1', expiry: new Date(Date.now() + 300 * DAY) } });
  await prisma.stockMovement.createMany({
    data: [
      { companyId, siteId: storeId, batchId: expired.id, type: 'OPENING', quantity: 50, actorId: actor.id },
      { companyId, siteId: storeId, batchId: earlyBatch, type: 'OPENING', quantity: 10, actorId: actor.id },
      { companyId, siteId: storeId, batchId: lateBatch, type: 'OPENING', quantity: 100, actorId: actor.id },
      { companyId, siteId: storeId, batchId: amoxBatch.id, type: 'OPENING', quantity: 20, actorId: actor.id },
    ],
  });

  const other = await prisma.company.create({ data: { name: `Issues Other ${run}` } });
  otherCompanyId = other.id;
  otherItemId = (await prisma.item.create({ data: { companyId: other.id, code: 'X', name: 'Other item' } })).id;
});

afterAll(async () => {
  const ids = [companyId, otherCompanyId];
  await prisma.issueLine.deleteMany({ where: { issue: { companyId: { in: ids } } } });
  await prisma.issue.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.batch.deleteMany({ where: { item: { companyId: { in: ids } } } });
  await prisma.item.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.staff.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.site.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

const issue = (role: string, body: object) =>
  request(app).post('/api/v1/issues').set('Authorization', `Bearer ${token[role]}`).send(body);

const prescription = {
  prescriberName: 'Dr. A. Joshi', prescriberRegNo: 'MMC-12345', prescriptionDate: '2026-12-01',
  patientName: 'R. Kale', patientAddress: '12 College Road, Nashik',
};

async function stockOf(batchId: string) {
  const s = await prisma.stockMovement.aggregate({ where: { companyId, siteId: storeId, batchId }, _sum: { quantity: true } });
  return s._sum.quantity ?? 0;
}

describe('Issues (BRD 5.1, R28, R29, R31-R33)', () => {
  it('counter staff issue a normal item, earliest usable expiry first, never the expired batch', async () => {
    const res = await issue('STORE_STAFF', { siteId: storeId, itemId: paraId, quantity: 15 });
    expect(res.status).toBe(201);
    expect(res.body.lines).toEqual([
      expect.objectContaining({ batchNumber: 'P-EARLY', quantity: 10 }),
      expect.objectContaining({ batchNumber: 'P-LATE', quantity: 5 }),
    ]);
    expect(await stockOf(earlyBatch)).toBe(0);
    expect(await stockOf(lateBatch)).toBe(95);
  });

  it('accepts productId as the item id too', async () => {
    const res = await issue('STORE_STAFF', { siteId: storeId, productId: paraId, quantity: 1 });
    expect(res.status).toBe(201);
  });

  it('acceptance 2: counter staff cannot issue a Schedule H item, even with a prescription', async () => {
    const before = await prisma.stockMovement.count({ where: { companyId, type: 'ISSUE' } });
    const res = await issue('STORE_STAFF', { siteId: storeId, itemId: amoxId, quantity: 1, ...prescription });
    expect(res.status).toBe(403);
    expect(await prisma.stockMovement.count({ where: { companyId, type: 'ISSUE' } })).toBe(before);
  });

  it('an admin cannot issue Schedule H either: only a Pharmacist (R31)', async () => {
    const res = await issue('ADMIN', { siteId: storeId, itemId: amoxId, quantity: 1, ...prescription });
    expect(res.status).toBe(403);
  });

  it('a Pharmacist must give prescriber name, registration number and date (R32)', async () => {
    const res = await issue('PHARMACIST', { siteId: storeId, itemId: amoxId, quantity: 1 });
    expect(res.status).toBe(400);
    const future = await issue('PHARMACIST', { siteId: storeId, itemId: amoxId, quantity: 1, ...prescription, prescriptionDate: '2099-01-01' });
    expect(future.status).toBe(400);
  });

  it('a Schedule H issue needs the patient name and address (register)', async () => {
    const { patientName: _n, patientAddress: _a, ...noPatient } = prescription;
    const res = await issue('PHARMACIST', { siteId: storeId, itemId: amoxId, quantity: 1, ...noPatient });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('patient');
  });

  it('a Pharmacist issues Schedule H with the prescription, and it shows in the register (R33)', async () => {
    const res = await issue('PHARMACIST', { siteId: storeId, itemId: amoxId, quantity: 2, ...prescription });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ scheduleH: true, prescriberRegNo: 'MMC-12345', issuedByRole: 'PHARMACIST' });

    const reg = await request(app)
      .get('/api/v1/issues?scheduleH=true&from=2020-01-01&to=2099-12-31')
      .set('Authorization', `Bearer ${token.VIEWER}`);
    expect(reg.status).toBe(200);
    expect(reg.body).toHaveLength(1);
    expect(reg.body[0]).toMatchObject({
      itemName: 'Amox 500', quantity: 2, prescriberName: 'Dr. A. Joshi',
      patientName: 'R. Kale', patientAddress: '12 College Road, Nashik', patientMissing: false,
    });
  });

  it('older Schedule H entries without patient details are listed for review', async () => {
    // An entry made before patient details were required
    const pharmacist = await prisma.staff.findFirstOrThrow({ where: { companyId, role: 'PHARMACIST' } });
    await prisma.issue.create({
      data: { companyId, siteId: storeId, itemId: amoxId, quantity: 1, issuedById: pharmacist.id, prescriberName: 'Dr. Old', prescriberRegNo: 'MMC-1' },
    });
    const res = await request(app)
      .get('/api/v1/issues?missingPatient=true')
      .set('Authorization', `Bearer ${token.VIEWER}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ prescriberName: 'Dr. Old', patientMissing: true });
  });

  it('refuses more than the usable stock (expired stock does not count)', async () => {
    const res = await issue('STORE_STAFF', { siteId: storeId, itemId: paraId, quantity: 1000 });
    expect(res.status).toBe(409);
    expect(res.body.available).toBe(94);
  });

  it('a viewer cannot issue', async () => {
    expect((await issue('VIEWER', { siteId: storeId, itemId: paraId, quantity: 1 })).status).toBe(403);
  });

  it('store staff can issue only at their own site (R2)', async () => {
    expect((await issue('STORE_STAFF', { siteId: store2Id, itemId: paraId, quantity: 1 })).status).toBe(403);
  });

  it("another company's item is not found", async () => {
    expect((await issue('STORE_STAFF', { siteId: storeId, itemId: otherItemId, quantity: 1 })).status).toBe(404);
  });

  it('20 issues at the same moment never take more than the stock (R11, R13)', async () => {
    // 94 left on P-LATE; ask for 20 x 5 = 100 at once
    const results = await Promise.all(
      Array.from({ length: 20 }, () => issue('STORE_STAFF', { siteId: storeId, itemId: paraId, quantity: 5 })),
    );
    const ok = results.filter((r) => r.status === 201).length;
    expect(ok).toBe(18); // 18 x 5 = 90
    expect(results.filter((r) => r.status === 409).length).toBe(2);
    expect(await stockOf(lateBatch)).toBe(4);
  });
});
