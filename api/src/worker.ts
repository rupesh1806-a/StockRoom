import { Worker } from 'bullmq';
import ExcelJS from 'exceljs';
import { connection, type ImportJobData } from './queue.js';

const worker = new Worker<ImportJobData>(
  'item-import',
  async (job) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(job.data.filePath);
    const rows = workbook.worksheets[0].rowCount - 1; // minus the header row
    console.log(`Job ${job.id}: file has ${rows} data rows`);
    return { rows };
  },
  { connection },
);

worker.on('completed', (job, result) => console.log('Completed job', job.id, result));
worker.on('failed', (job, err) => console.error('Failed job', job?.id, err.message));

console.log('Worker is waiting for jobs...');