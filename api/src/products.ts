import { Router } from 'express';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { requireAuth, AuthUser } from './auth.js';

export const productsRouter = Router();

// Every route below needs a login
productsRouter.use(requireAuth);

// GET /api/v1/products?search=para
productsRouter.get('/', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  const items = await prisma.item.findMany({
    where: {
      companyId: user.companyId,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { genericName: { contains: search, mode: 'insensitive' } },
              { variants: { some: { barcode: search } } },
            ],
          }
        : {}),
    },
    include: { variants: true },
    orderBy: { name: 'asc' },
    take: 50,
  });

  res.json(items);
});


// Who may change the minimum stock of a medicine
const CAN_SET_MIN = ['ADMIN', 'WAREHOUSE_MANAGER', 'STORE_MANAGER', 'PHARMACIST'];

// A whole number from 0 up, or null to clear it
const minStockSchema = z.object({ minStock: z.number().int().min(0).nullable() });

// PATCH /api/v1/products/:id/min-stock  { "minStock": 50 }
productsRouter.patch('/:id/min-stock', async (req, res) => {
  const user = res.locals.user as AuthUser;
  if (!CAN_SET_MIN.includes(user.role)) {
    res.status(403).json({ error: 'You are not allowed to change the minimum stock' });
    return;
  }
  const parsed = minStockSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'minStock must be a whole number (0 or more) or null' });
    return;
  }

  // Only a medicine of the user's own company can be changed
  const changed = await prisma.item.updateMany({
    where: { id: req.params.id, companyId: user.companyId },
    data: { minStock: parsed.data.minStock },
  });
  if (changed.count === 0) {
    res.status(404).json({ error: 'Medicine not found' });
    return;
  }
  res.json({ id: req.params.id, minStock: parsed.data.minStock });
});