# StockRoom: Greenkettle Pharmacy Group

Stock control system for Greenkettle Pharmacy Group (6 pharmacy stores + 1 warehouse, Nashik).
One view of stock across all sites, earliest expiry first, and Schedule H items issued only by a pharmacist.

## Tech stack
React 18 + TypeScript (web) · Node.js 22 + TypeScript + Express (api) · PostgreSQL + Prisma · Redis + BullMQ · Socket.io · Docker

## Folder structure
```
web/                 React app (screens)
api/                 Node API (backend)
api/prisma/          database schema
docs/                project documents
docker-compose.yml   PostgreSQL + Redis for local development
```

## Run locally
1. Start the database and Redis:
   `docker compose up -d postgres redis`
2. Start the API (http://localhost:4000):
   `cd api && cp .env.example .env && npm install && npm run dev`
3. Start the web app (http://localhost:5173):
   `cd web && npm install && npm run dev`

Health check: http://localhost:4000/api/v1/health → `{"status":"ok"}`

Note: PostgreSQL runs on port **5433** on your laptop (to avoid clashing with any PostgreSQL already installed).