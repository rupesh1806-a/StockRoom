import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET, requireAuth, type AuthUser } from './auth.js';

let io: Server | null = null;

// Start Socket.io on the same server (same port) as the REST API
export function startRealtime(httpServer: HttpServer) {
  io = new Server(httpServer, { cors: { origin: '*' } });

  // Only logged-in users may connect: check the same JWT token as the REST API
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token as string;
      socket.data.user = jwt.verify(token, JWT_SECRET) as AuthUser;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as AuthUser;
    // One "room" per company, so a company only hears its own updates
    socket.join(`company:${user.companyId}`);
    socket.emit('hello', { message: 'Live updates connected' });
  });
}

// Send an event to every open screen of one company
export function emitToCompany(companyId: string, event: string, data: unknown) {
  io?.to(`company:${companyId}`).emit(event, data);
}

// POST /api/v1/live/test : sends a test event to all open screens of my company
export const liveRouter = Router();
liveRouter.use(requireAuth);
liveRouter.post('/test', (_req, res) => {
  const user = res.locals.user as AuthUser;
  emitToCompany(user.companyId, 'test', { message: 'Hello from the server', at: new Date().toISOString() });
  res.json({ sent: true });
});