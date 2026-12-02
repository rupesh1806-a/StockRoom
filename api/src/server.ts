import express from 'express';

const app = express();
app.use(express.json());

// Health check: a fixed address the LogicVeda platform tests
app.get('/api/v1/health', (_req, res) => {
  res.json({ status: 'ok' });
});

const port = Number(process.env.PORT) || 4000;
app.listen(port, () => {
  console.log(`API running on http://localhost:${port}`);
});