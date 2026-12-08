import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  // Make two test companies
  const a = await prisma.company.create({ data: { name: 'Test Company A' } });
  const b = await prisma.company.create({ data: { name: 'Test Company B' } });

  // 1. First item with code PARA500 in Company A
  await prisma.item.create({
    data: { companyId: a.id, code: 'PARA500', name: 'Paracetamol 500mg' },
  });
  console.log('1. PARA500 in Company A: saved OK');

  // 2. Same code again in Company A: must FAIL
  try {
    await prisma.item.create({
      data: { companyId: a.id, code: 'PARA500', name: 'Duplicate' },
    });
    console.log('2. Duplicate in Company A: saved (WRONG!)');
  } catch (e: any) {
    console.log('2. Duplicate in Company A: failed with', e.code, '(correct)');
  }

  // 3. Same code in Company B: must WORK
  await prisma.item.create({
    data: { companyId: b.id, code: 'PARA500', name: 'Paracetamol 500mg' },
  });
  console.log('3. PARA500 in Company B: saved OK');
}

main().finally(() => prisma.$disconnect());