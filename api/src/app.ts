import express from 'express';
import cors from 'cors';
import { authRouter } from './auth.js';
import { productsRouter } from './products.js';
import { stockRouter } from './stock.js';
import { purchaseOrdersRouter, receiptsRouter } from './receipts.js';
import { transfersRouter } from './transfers.js';
import { inventoryRouter } from './inventory.js';
import { liveRouter } from './realtime.js';
import { countsRouter } from './counts.js';
import { issuesRouter } from './issues.js';
import { reportsRouter } from './reports.js';
import { recallsRouter } from './recalls.js';

export const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok' });
});

app.use('/api/v1/auth', authRouter);
app.use('/api/v1/products', productsRouter);
app.use('/api/v1/stock', stockRouter);
app.use('/api/v1/purchase-orders', purchaseOrdersRouter);
app.use('/api/v1/receipts', receiptsRouter);
app.use('/api/v1/transfers', transfersRouter);
app.use('/api/v1/inventory', inventoryRouter);
app.use('/api/v1/live', liveRouter);
app.use('/api/v1/counts', countsRouter);
app.use('/api/v1/issues', issuesRouter);
app.use('/api/v1/reports', reportsRouter);
app.use('/api/v1/recalls', recallsRouter);