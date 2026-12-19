import ExcelJS from 'exceljs';
import { mkdir, writeFile } from 'node:fs/promises';
import { prisma } from '../prisma.js';
import {
  text, makeItemCode, parseSchedule, parsePack, parseExpiry,
  parseCost, normalizeSupplier, openingBatchNumber, qtyToUnits,
} from './clean.js';

type RowStatus = 'LOADED' | 'CORRECTED' | 'SKIPPED';
type ReportRow = { row: number; status: RowStatus; itemCode: string; itemName: string; notes: string[] };

const QTY_COLUMNS = ['QTY_S01', 'QTY_S02', 'QTY_S03', 'QTY_S04', 'QTY_S05', 'QTY_S06', 'QTY_WH'];
const REPORT_PATH = 'reports/item-import-report.csv';

export async function loadItems(
  companyId: string,
  filePath: string,
  onProgress?: (percent: number) => Promise<void>,
) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.worksheets[0];

  // Find each column's number from the header row, e.g. ITEM_NM -> 1
  const headerRow = sheet.getRow(1);
  const col: Record<string, number> = {};
  headerRow.eachCell((c, n) => { col[text(c.value)] = n; });
  const cell = (row: typeof headerRow, name: string) => row.getCell(col[name]).value;

  // Sites: Excel column -> site id (QTY_S01 -> site S01, QTY_WH -> site WH)
  const sites = await prisma.site.findMany({ where: { companyId } });
  const siteIdFor: Record<string, string> = {};
  for (const c of QTY_COLUMNS) {
    const code = c.replace('QTY_', '');
    const site = sites.find((s) => s.code === code);
    if (!site) throw new Error(`Site ${code} missing: run the seed first`);
    siteIdFor[c] = site.id;
  }

  // Opening stock is recorded as done by the company's admin
  const admin = await prisma.staff.findFirst({ where: { companyId, role: 'ADMIN' } });
  if (!admin) throw new Error('No admin user: run the seed first');
  const today = new Date();

  const report: ReportRow[] = [];
  const barcodeOwner = new Map<string, string>(); // barcode -> first item code that used it
  const total = sheet.rowCount - 1;

  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const notes: string[] = [];
    const itemName = text(cell(row, 'ITEM_NM'));

    // No name = we cannot load it
    if (!itemName) {
      report.push({ row: r, status: 'SKIPPED', itemCode: '', itemName: '', notes: ['item name missing'] });
      continue;
    }

    const itemCode = makeItemCode(itemName);
    const genericName = text(cell(row, 'GEN_NM'));
    if (!genericName) notes.push('generic name missing');

    const sch = parseSchedule(cell(row, 'SCH'));
    const pack = parsePack(cell(row, 'PK'));
    const exp = parseExpiry(cell(row, 'EXP'));
    const cost = parseCost(cell(row, 'COST'));
    const supp = normalizeSupplier(cell(row, 'SUPP'));
    for (const n of [sch.note, pack.note, exp.note, cost.note, supp.note]) if (n) notes.push(n);

    // Stock per site, in the smallest unit (tablets)
    const unitsAt: Record<string, number> = {};
    for (const c of QTY_COLUMNS) {
      const q = qtyToUnits(cell(row, c), pack.unitsPerPack, c);
      unitsAt[c] = q.units;
      if (q.note) notes.push(q.note);
    }

    // Item: create once; running again finds the same code and changes nothing
    const item = await prisma.item.upsert({
      where: { companyId_code: { companyId, code: itemCode } },
      update: {},
      create: {
        companyId,
        code: itemCode,
        name: itemName,
        genericName: genericName || null,
        manufacturer: text(cell(row, 'MFR')) || null,
        scheduleH: sch.scheduleH,
      },
    });

    // Barcode: if another item already uses it, don't copy it
    let barcode: string | null = text(cell(row, 'BARCD')) || null;
    if (barcode) {
      const owner = barcodeOwner.get(barcode);
      if (owner && owner !== itemCode) {
        notes.push(`barcode ${barcode} already used by ${owner}, not set`);
        barcode = null;
      } else {
        barcodeOwner.set(barcode, itemCode);
      }
    }

    // Pack variant: also created once
    await prisma.itemVariant.upsert({
      where: { itemId_packName: { itemId: item.id, packName: pack.packName } },
      update: {},
      create: { itemId: item.id, packName: pack.packName, unitsPerPack: pack.unitsPerPack, barcode },
    });

    // Opening stock: one batch (from the expiry) + one OPENING movement per site
    const hasStock = QTY_COLUMNS.some((c) => unitsAt[c] > 0);
    if (hasStock) {
      if (!exp.expiry) {
        notes.push('stock not loaded: expiry missing');
      } else {
        // Mentor: load expired stock too. It is blocked from transfers by the expiry check (R29).
        if (exp.expiry < today) notes.push('already expired: loaded but blocked from transfers');
        const batchNumber = openingBatchNumber(exp.expiry);
        const batch = await prisma.batch.upsert({
          where: { itemId_batchNumber: { itemId: item.id, batchNumber } },
          update: {},
          create: {
            itemId: item.id,
            batchNumber,
            expiry: exp.expiry,
            supplierName: supp.supplier || null,
            costPerPack: cost.cost,
          },
        });

        for (const c of QTY_COLUMNS) {
          if (unitsAt[c] <= 0) continue;
          // Loading the same file row again finds this movement and skips it (no double stock)
          const reason = `Opening stock, file row ${r}`;
          const already = await prisma.stockMovement.findFirst({
            where: { batchId: batch.id, siteId: siteIdFor[c], type: 'OPENING', reason },
          });
          if (!already) {
            await prisma.stockMovement.create({
              data: {
                companyId,
                siteId: siteIdFor[c],
                batchId: batch.id,
                type: 'OPENING',
                quantity: unitsAt[c],
                actorId: admin.id,
                reason,
              },
            });
          }
        }
      }
    }

    report.push({ row: r, status: notes.length ? 'CORRECTED' : 'LOADED', itemCode, itemName, notes });
    if (onProgress && r % 200 === 0) await onProgress(Math.round(((r - 1) / total) * 100));
  }

  // Write the row-by-row report as a CSV file (opens in Excel)
  const csv = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [
    'row,status,item_code,item_name,notes',
    ...report.map((x) => [x.row, x.status, x.itemCode, x.itemName, x.notes.join('; ')].map(csv).join(',')),
  ];
  await mkdir('reports', { recursive: true });
  await writeFile(REPORT_PATH, lines.join('\n'));

  return {
    totalRows: report.length,
    loaded: report.filter((x) => x.status === 'LOADED').length,
    corrected: report.filter((x) => x.status === 'CORRECTED').length,
    skipped: report.filter((x) => x.status === 'SKIPPED').length,
    itemsInDb: await prisma.item.count({ where: { companyId } }),
    variantsInDb: await prisma.itemVariant.count({ where: { item: { companyId } } }),
    batchesInDb: await prisma.batch.count({ where: { item: { companyId } } }),
    openingUnits:
      (await prisma.stockMovement.aggregate({ where: { companyId, type: 'OPENING' }, _sum: { quantity: true } }))
        ._sum.quantity ?? 0,
    report: REPORT_PATH,
  };
}