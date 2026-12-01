# Team Roles and Module Split: StockRoom Phase 1

**Team:** ARJMTVAK
**Project:** StockRoom Phase 1, Inventory Core (client: Greenkettle Pharmacy Group)
**Agreed on:** 1 Dec 2026, in the team chat, by all four members

## Module owners

| # | Module | What it covers | Owner |
|---|---|---|---|
| 1 | Organisation | Companies, sites, users, roles, login, company separation | Adari |
| 2 | Item master | Medicines, pack variants, codes, search | Joshi |
| 3 | Stock ledger | Movements (never edited), stock on hand, FEFO, Schedule H on issue | Tanishka |
| 4 | Receiving | Purchase orders, part receipts, block over-receipt | Tanishka |
| 5 | Transfers | Dispatch and receive, stock in transit | ATOHOUN |
| 6 | Counts | Count entry, approval, adjustment | ATOHOUN |
| 7 | Data loader | Excel import as a background job, row-by-row report | Joshi |
| 8 | Live updates | Stock changes on screen without refresh (Socket.io) | Adari |

## Other roles

| Role | Owner |
|---|---|
| Repository setup, CI and deployment | Adari |
| Near-expiry return list and printed documents | First member to finish their modules |

## How we work

- One branch per task, named `task/<short-name>`.
- Every change goes through a pull request, reviewed by one teammate before merging.
- Nobody pushes directly to `main`.
- Each member commits their own work from their own GitHub account.