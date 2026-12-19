import { PrismaClient, Role, SiteType } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
    // 1. Company (create only if it doesn't exist yet)
    let company = await prisma.company.findFirst({
        where: { name: 'Greenkettle Pharmacy Group' },
    });
    if (!company) {
        company = await prisma.company.create({
            data: { name: 'Greenkettle Pharmacy Group' },
        });
    }

    // 2. Sites: 1 warehouse + 6 stores
    const sites: { code: string; name: string; type: SiteType }[] = [
        { code: 'WH', name: 'Central Warehouse (Satpur)', type: SiteType.WAREHOUSE },
        { code: 'S01', name: 'Store S01', type: SiteType.STORE },
        { code: 'S02', name: 'Store S02', type: SiteType.STORE },
        { code: 'S03', name: 'Store S03', type: SiteType.STORE },
        { code: 'S04', name: 'Store S04', type: SiteType.STORE },
        { code: 'S05', name: 'Store S05', type: SiteType.STORE },
        { code: 'S06', name: 'Store S06', type: SiteType.STORE },
    ];
    for (const s of sites) {
        await prisma.site.upsert({
            where: { companyId_code: { companyId: company.id, code: s.code } },
            update: {},
            create: { ...s, companyId: company.id },
        });
    }

    // 3. One admin user (password is stored as a hash)
    const password = process.env.SEED_ADMIN_PASSWORD ?? 'demo1234';
    const passwordHash = await bcrypt.hash(password, 10);
    await prisma.staff.upsert({
        where: { companyId_email: { companyId: company.id, email: 'admin@greenkettle.test' } },
        update: {},
        create: {
            companyId: company.id,
            name: 'Admin',
            email: 'admin@greenkettle.test',
            passwordHash,
            role: Role.ADMIN,
        },
    });

    // 3b. Demo logins, one per role (BRD Annexure A.4: "a test login per role").
    // Created only when DEMO_PASSWORD is set, so no password lives in the code.
    // The demo password is listed in the README for reviewers; the real admin above stays private.
    const demoPassword = process.env.DEMO_PASSWORD;
    if (demoPassword) {
        const s01 = await prisma.site.findUniqueOrThrow({ where: { companyId_code: { companyId: company.id, code: 'S01' } } });
        const wh = await prisma.site.findUniqueOrThrow({ where: { companyId_code: { companyId: company.id, code: 'WH' } } });
        const demoHash = await bcrypt.hash(demoPassword, 10);
        const demo: { email: string; name: string; role: Role; siteId: string | null }[] = [
            { email: 'demo.admin@greenkettle.test', name: 'Demo Admin', role: Role.ADMIN, siteId: null },
            { email: 'demo.warehouse@greenkettle.test', name: 'Demo Warehouse Manager', role: Role.WAREHOUSE_MANAGER, siteId: wh.id },
            { email: 'demo.pharmacist@greenkettle.test', name: 'Demo Pharmacist (S01)', role: Role.PHARMACIST, siteId: s01.id },
            { email: 'demo.manager@greenkettle.test', name: 'Demo Store Manager (S01)', role: Role.STORE_MANAGER, siteId: s01.id },
            { email: 'demo.staff@greenkettle.test', name: 'Demo Counter Staff (S01)', role: Role.STORE_STAFF, siteId: s01.id },
            { email: 'demo.viewer@greenkettle.test', name: 'Demo Viewer (Accounts)', role: Role.VIEWER, siteId: null },
        ];
        for (const d of demo) {
            await prisma.staff.upsert({
                where: { companyId_email: { companyId: company.id, email: d.email } },
                update: { passwordHash: demoHash, role: d.role, siteId: d.siteId, isActive: true },
                create: { companyId: company.id, ...d, passwordHash: demoHash },
            });
        }
        console.log(`Demo logins ready: ${demo.length} (one per role)`);
    }

    // 4. A few sample medicines with packs
    const items = [
        { code: 'PARA500', name: 'Paracetamol 500mg Tablet', genericName: 'Paracetamol', strength: '500mg', scheduleH: false },
        { code: 'AZI500', name: 'Azithromycin 500mg Tablet', genericName: 'Azithromycin', strength: '500mg', scheduleH: true },
        { code: 'CET10', name: 'Cetirizine 10mg Tablet', genericName: 'Cetirizine', strength: '10mg', scheduleH: false },
        { code: 'AMOX250', name: 'Amoxicillin 250mg Capsule', genericName: 'Amoxicillin', strength: '250mg', scheduleH: true },
    ];
    for (const it of items) {
        await prisma.item.upsert({
            where: { companyId_code: { companyId: company.id, code: it.code } },
            update: {},
            create: {
                ...it,
                companyId: company.id,
                variants: {
                    create: [
                        { packName: 'Strip of 10', unitsPerPack: 10 },
                        { packName: 'Box of 100', unitsPerPack: 100 },
                    ],
                },
            },
        });
    }

    console.log('Seed done: 1 company, 7 sites, 1 admin, 4 items');
}

main().finally(() => prisma.$disconnect());