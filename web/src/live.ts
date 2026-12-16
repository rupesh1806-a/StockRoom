import { io, type Socket } from 'socket.io-client';
import { API_URL } from './api';

// Open the live "phone line" to the server, using the same login token as the API
export function connectLive(token: string): Socket {
  return io(API_URL, { auth: { token } });
}