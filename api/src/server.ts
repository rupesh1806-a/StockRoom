import { createServer } from 'node:http';
import { app } from './app.js';
import { startRealtime } from './realtime.js';

const port = Number(process.env.PORT) || 4000;

// One HTTP server for both: Express (REST API) and Socket.io (live updates)
const server = createServer(app);
startRealtime(server);

server.listen(port, () => {
  console.log(`API running on http://localhost:${port}`);
});