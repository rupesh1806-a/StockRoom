import { Worker } from 'bullmq';
import { connection, type ImportJobData } from './queue.js';
import { loadItems } from './loader/loadItems.js';

const worker = new Worker<ImportJobData>(
    'item-import',
    async (job) => {
        console.log(`Job ${job.id}: loading ${job.data.filePath} ...`);
        return loadItems(job.data.companyId, job.data.filePath, (p) => job.updateProgress(p));
    },
    { connection },
);

worker.on('progress', (job, p) => console.log(`Job ${job.id}: ${p}%`));
worker.on('completed', (job, result) => console.log('Completed job', job.id, result));
worker.on('failed', (job, err) => console.error('Failed job', job?.id, err.message));

console.log('Worker is waiting for jobs...');