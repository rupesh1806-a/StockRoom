# StockRoom: Greenkettle Pharmacy Group

Stock control system for Greenkettle Pharmacy Group (6 pharmacy stores + 1 warehouse, Nashik).
One view of stock across all sites, earliest expiry first, and Schedule H items issued only by a pharmacist.

**Live site:** https://stockroom-web-35va.onrender.com
**Live API:** https://stockroom-api-eopk.onrender.com/api/v1/health

LogicVeda internship, Web Development, Month 1: **StockRoom Phase 1: Inventory Core** (release v1.0.0). Team No 5.

## Demo logins (one per role)

All demo accounts use the password **`Demo@Greenkettle1`**. They exist only for reviewers.

| Role | Email | Can do |
|---|---|---|
| Admin | demo.admin@greenkettle.test | Everything, any site |
| Warehouse Manager | demo.warehouse@greenkettle.test | Receiving, transfers, approve any count |
| Pharmacist (S01) | demo.pharmacist@greenkettle.test | Issue Schedule H items with a prescription |
| Store Manager (S01) | demo.manager@greenkettle.test | Receive transfers, approve small count differences |
| Counter Staff (S01) | demo.staff@greenkettle.test | Look up stock, issue non-Schedule H items, count |
| Viewer (Accounts) | demo.viewer@greenkettle.test | Read only |

## What it does

| Screen | What you can do | BRD |
|---|---|---|
| Dashboard | Medicines, out of stock, low stock, near expiry, stock on the van, counts waiting | |
| Inventory | Stock of every medicine at every site, live from the ledger; search as you type; min stock per item | R7, R9, R12 |
| Receiving | Purchase orders; part receipts; over-receipt refused; batch and expiry compulsory | R14 to R17 |
| Issue | Counter issue, earliest expiry first; Schedule H only by a pharmacist with prescriber details; Schedule H register for any period | R28, R29, R31 to R33 |
| Transfers | Two steps (dispatch, receive); stock on the van shows as in transit; batches picked by FEFO; expired stock blocked | R18, R19, R28, R29 |
| Counts | Counter does not see the system figure; differences change stock only after approval with a reason; large differences need a senior | R23 to R25, rule 6 |
| Near expiry | Return-to-supplier list for any date (60-day window), by supplier, printable | R35, rule 8 |

Other parts:
- **Ledger:** stock is never edited. Every change is a movement with user and time; stock = sum of movements. Stock can never go below zero.
- **Multi-company:** every query is filtered by the company in the login token. Another company's record returns 404.
- **Live updates:** Socket.io pushes `stock:changed`, so open screens refresh without a reload.
- **Data load:** the client's item file loads as a BullMQ background job with a row-by-row report (loaded / corrected / left out).

Design choices and their reasons are in [docs/decisions.md](docs/decisions.md).

## Tech stack
React 18 + TypeScript (web) · Node.js 22 + TypeScript + Express (api) · PostgreSQL + Prisma · Redis + BullMQ · Socket.io · Docker · GitHub Actions · Render

## Folder structure
```
web/                 React app (screens)
api/                 Node API (backend)
api/prisma/          database schema and migrations
api/test/            automated tests (vitest + supertest)
docs/                decisions, rules, change request
docker-compose.yml   PostgreSQL + Redis for local development
```

## Run locally
1. Start the database and Redis:
   `docker compose up -d`
2. Start the API (http://localhost:4000):
   `cd api && cp .env.example .env && npm install && npx prisma migrate deploy && npm run dev`
3. Create the company, sites, admin and demo logins:
   `cd api && SEED_ADMIN_PASSWORD=<choose one> DEMO_PASSWORD=Demo@Greenkettle1 npx tsx src/scripts/seed.ts`
4. Start the web app (http://localhost:5173):
   `cd web && npm install && npm run dev`
5. (Optional) Load the client item file (`api/data/GK_ITEM_EXPORT_19NOV.xlsx`, not in git):
   terminal 1 `cd api && npx tsx src/worker.ts`, terminal 2 `cd api && npx tsx src/scripts/enqueue-import.ts`.
   The row report is written to `api/reports/item-import-report.csv`.

PostgreSQL runs on port **5433** on your laptop (to avoid clashing with any PostgreSQL already installed).

## Tests
`cd api && npm test` (needs Docker running). The tests cover the acceptance points:
another company's data is not visible, counter staff cannot issue Schedule H, 50 parallel receipts and 20 parallel issues keep stock correct, FEFO, over-receipt refused, a transfer cannot be received twice, large count differences need a senior, and the returns list by date.
GitHub Actions runs the tests and the web build on every pull request.

## Fixed API addresses (BRD Annexure A.3)

| Address | Use |
|---|---|
| `POST /api/v1/auth/login` | Sign in (`email`, `password`) |
| `GET /api/v1/products?search=` | Item search |
| `GET /api/v1/stock?productId=` | Stock by site and batch, with in transit |
| `POST /api/v1/receipts` | Receive against a PO line |
| `POST /api/v1/transfers` | Create a transfer (then `POST /api/v1/transfers/{id}/dispatch`) |
| `POST /api/v1/transfers/{id}/receive` | Receive a transfer |
| `POST /api/v1/issues` | Issue stock (`siteId`, `itemId` or `productId`, `quantity`; Schedule H also `prescriberName`, `prescriberRegNo`, `prescriptionDate`) |
| `GET /api/v1/issues?scheduleH=true&from=&to=` | Schedule H register |
| `POST /api/v1/counts`, `POST /api/v1/counts/{id}/approve` | Counts |
| `GET /api/v1/reports/returns?date=YYYY-MM-DD` | Near-expiry return list |
| `GET /api/v1/health` | Health check |
