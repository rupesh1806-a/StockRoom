import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

const run = Date.now();
let companyId: string;
let token: string;

beforeAll(async () => {
  companyId = (await prisma.company.create({ data: { name: `Returns Test ${run}` } })).id;
  const site = await prisma.site.create({ data: { companyId, code: 'S01', name: 'Store 1', type: 'STORE' } });
  const email = `returns-${run}@test.local`;
  const staff = await prisma.staff.create({
    data: { companyId, siteId: site.id, name: 'Viewer', email, passwordHash: await bcrypt.hash('pw-returns', 4), role: 'VIEWER' },
  });
  token = (await request(app).post('/api/v1/auth/login').send({ email, password: 'pw-returns' })).body.token;

  const item = await prisma.item.create({ data: { companyId, code: 'R1', name: 'Return item' } });
  const mk = (batchNumber: string, expiry: string, supplierName: string) =>
    prisma.batch.create({ data: { itemId: item.id, batchNumber, expiry: new Date(expiry), supplierName, costPerPack: 12.5 } });
  const a = await mk('JAN', '2027-01-31', 'Alpha Pharma');
  const b = await mk('MAR', '2027-03-31', 'Beta Medico');
  for (const [batch, qty] of [[a, 30], [b, 40]] as const) {
    await prisma.stockMovement.create({ data: { companyId, siteId: site.id, batchId: batch.id, type: 'OPENING', quantity: qty, actorId: staff.id } });
  }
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

const get = (q: string) => request(app).get(`/api/v1/reports/returns${q}`).set('Authorization', `Bearer ${token}`);

describe('GET /api/v1/reports/returns?date= (R35, acceptance 8)', () => {
  it('lists batches expiring within 60 days of the chosen date, by supplier', async () => {
    const res = await get('?date=2027-01-15'); // window to 16 Mar: JAN only
    expect(res.status).toBe(200);
    expect(res.body.rows.map((r: { batchNumber: string }) => r.batchNumber)).toEqual(['JAN']);
    expect(res.body.suppliers).toEqual([{ supplierName: 'Alpha Pharma', batches: 1, units: 30 }]);
    expect(res.body.rows[0]).toMatchObject({ site: 'S01', quantity: 30, costPerPack: 12.5, expired: false });
  });

  it('a later date brings in the next batch and marks the passed one expired', async () => {
    const res = await get('?date=2027-02-15');
    expect(res.body.rows.map((r: { batchNumber: string; expired: boolean }) => [r.batchNumber, r.expired])).toEqual([
      ['JAN', true],
      ['MAR', false],
    ]);
  });

  it('rejects a bad date', async () => {
    expect((await get('?date=15-01-2027')).status).toBe(400);
  });
});
