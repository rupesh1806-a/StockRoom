import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const connection = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
});

export type ImportJobData = { companyId: string; filePath: string };

export const importQueue = new Queue<ImportJobData>('item-import', { connection });