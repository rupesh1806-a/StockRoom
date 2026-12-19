import { Router } from 'express';
import { requireAuth, type AuthUser } from './auth.js';
import { buildReturnList } from './returns.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

// GET /api/v1/reports/returns?date=YYYY-MM-DD&siteId=  → near-expiry list for a chosen date (acceptance 8)
reportsRouter.get('/returns', async (req, res) => {
  const user = res.locals.user as AuthUser;
  const raw = typeof req.query.date === 'string' ? req.query.date : '';
  let date = new Date();
  if (raw) {
    date = new Date(`${raw}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(date.getTime())) {
      res.status(400).json({ error: 'date must be YYYY-MM-DD' });
      return;
    }
  }
  const siteId = typeof req.query.siteId === 'string' && req.query.siteId ? req.query.siteId : undefined;
  res.json(await buildReturnList(user.companyId, date, siteId));
});
