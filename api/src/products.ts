import { Router } from 'express';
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