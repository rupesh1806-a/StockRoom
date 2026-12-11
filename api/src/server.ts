import { productsRouter } from './products.js';
import express from 'express';
import cors from 'cors';
import { authRouter } from './auth.js';

const app = express();
app.use(cors());
app.use(express.json());

// Health check: a fixed address the LogicVeda platform tests
app.get('/api/v1/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api/v1/auth', authRouter);
app.use('/api/v1/products', productsRouter);
const port = Number(process.env.PORT) || 4000;
app.listen(port, () => {
  console.log(`API running on http://localhost:${port}`);
});