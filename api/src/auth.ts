import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from './prisma.js';

export const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-secret-change-me';

export type AuthUser = { staffId: string; companyId: string; role: string };

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

export const authRouter = Router();

// POST /api/v1/auth/login
authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }
  const { email, password } = parsed.data;

  const staff = await prisma.staff.findFirst({ where: { email, isActive: true } });
  if (!staff || !(await bcrypt.compare(password, staff.passwordHash))) {
    res.status(401).json({ error: 'Wrong email or password' });
    return;
  }

  const token = jwt.sign(
    { staffId: staff.id, companyId: staff.companyId, role: staff.role },
    JWT_SECRET,
    { expiresIn: '8h' },
  );
  res.json({ token, user: { name: staff.name, role: staff.role } });
});

// Middleware: lets a request through only with a valid token
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    res.status(401).json({ error: 'Login required' });
    return;
  }
  try {
    res.locals.user = jwt.verify(token, JWT_SECRET) as AuthUser;
    next();
  } catch {
    res.status(401).json({ error: 'Session expired, please log in again' });
  }
}