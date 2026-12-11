import ExcelJS from 'exceljs';

const FILE = 'data/GK_ITEM_EXPORT_19NOV.xlsx';

async function main() {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(FILE);

  const sheet = workbook.worksheets[0];
  console.log('Sheet:', sheet.name, '| rows including header:', sheet.rowCount);

  // Row 1 = column names
  const header = (sheet.getRow(1).values as unknown[]).slice(1);
  console.log('Columns:', header);

  // Rows 2 to 6 = first five data rows
  for (let r = 2; r <= 6; r++) {
    console.log(r, (sheet.getRow(r).values as unknown[]).slice(1));
  }
}

main();