import { prisma } from '../prisma.js';
import { importQueue, connection } from '../queue.js';

const company = await prisma.company.findFirstOrThrow({
  where: { name: 'Greenkettle Pharmacy Group' },
});

const job = await importQueue.add('load-items', {
  companyId: company.id,
  filePath: 'data/GK_ITEM_EXPORT_19NOV.xlsx',
});
console.log('Job added to queue, id:', job.id);

await importQueue.close();
await prisma.$disconnect();
await connection.quit();