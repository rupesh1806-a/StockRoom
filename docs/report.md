# StockRoom Phase 1: Inventory Core

**Project report, release v1.0.0**

| | |
|---|---|
| Name | Joshi Morardas Rajeshbhai |
| Team | Team No 5 (Adari Rupesh, Tanishka, ATOHOUN, Joshi Morardas) |
| Programme | LogicVeda internship, Web Development, Month 1 |
| Client | Greenkettle Pharmacy Group, Nashik (contact: Meera Kulkarni, Operations Head) |
| Mentor | Shaurya Pandey |
| Source code | https://github.com/rupesh1806-a/StockRoom |
| Live site | https://stockroom-web-35va.onrender.com |
| Date | 25 December 2026 |

---

## 1. Overview

Greenkettle Pharmacy Group runs six pharmacy stores and one warehouse (Satpur) in Nashik, linked by one van. Before this project each store kept its own stock in an old program, batches and expiry were typed by hand, transfers went on paper, and counts were done once a month by overwriting the numbers. Schedule H (prescription-only) medicines were sometimes issued by counter staff.

StockRoom gives the group **one view of stock across all seven sites**. Every change in stock is recorded, the earliest-expiring batch always leaves first, expired stock is blocked, and Schedule H medicines can be issued only by a pharmacist with the prescription details.

The requirements come from the client's Business Requirements Document (BRD v1.0) and the client's answers in the Team Workspace.

## 2. Tech stack

| Part | Technology |
|---|---|
| Web app | React 18, TypeScript, Vite |
| API | Node.js 22, TypeScript, Express 5, zod for input checks |
| Database | PostgreSQL with Prisma (schema and migrations) |
| Background jobs | Redis + BullMQ (loading the client's item file) |
| Live updates | Socket.io (stock changes appear without a refresh) |
| Login | JWT tokens, bcrypt password hashes |
| Tests | Vitest + Supertest (62 automated tests) |
| Delivery | Docker Compose (local), GitHub Actions (tests + build on every PR), Render (live) |

## 3. Architecture

```
Browser (React)  ──HTTP + JWT──►  Express API  ──Prisma──►  PostgreSQL
      ▲                               │   │
      └──────── Socket.io ◄───────────┘   └──► Redis/BullMQ ──► worker loads the Excel file
            "stock:changed"
```

Main ideas:

1. **Stock ledger.** Stock is never edited. Every change (opening, receipt, issue, transfer out/in, adjustment) is a new `StockMovement` row with the user and time. Stock on hand = sum of movements. Stock can never go below zero.
2. **Multi-company.** The company comes from the login token, and every query is filtered by it. A record from another company returns "not found" (404).
3. **Batches and FEFO.** All stock is held by batch with an expiry date. Issues and transfers pick the earliest expiry first; expired batches are never picked.
4. **Safe under load.** Steps that must not happen twice (receiving over the order, receiving a transfer twice, approving a count twice) change the status and check it in one database step. Issues lock the item's batches while they pick stock, so two counters cannot take the same last units.
5. **Roles on the server.** Every rule about who can do what is checked in the API, not only on the screen.

Data model (main tables): Company, Site, Staff (role + site), Item, ItemVariant (packs), Batch, StockMovement, PurchaseOrder + lines, Transfer + lines, StockCount + lines, Issue + lines.

## 4. How the project works (screens)

Each person logs in with their own account; the role decides what they can do.

![Login](screens/0-login.jpg)

### 4.1 Dashboard
Six cards: medicines, out of stock, low stock, near-expiry batches, transfers on the van, counts waiting for approval. Each card opens its page.

![Dashboard](screens/1-dashboard.jpg)

### 4.2 Inventory
Every medicine with stock at each site, live from the ledger. Search as you type by name, generic name or code. Filters for out of stock, low stock (minimum set per item), and expiring within 60 days. "View batches" shows each batch in FEFO order.

![Inventory](screens/2-inventory.jpg)

### 4.3 Receiving (R14 to R17)
Create a purchase order (supplier, site, medicine, quantity). Receive it in one or more deliveries with batch number and expiry. Receiving more than ordered is refused by the API.

![Receiving](screens/3-receiving.jpg)

### 4.4 Issue (R28, R29, R31 to R33)
Counter staff choose the site, medicine and quantity; the system picks the batch. For a Schedule H medicine the screen asks for the prescriber's name, registration number and prescription date, and **only a pharmacist** can issue it. Counter staff, and even an admin, get "Only a Pharmacist can issue a Schedule H item". The Schedule H register can be filtered by date and printed for the drug inspector.

![Issue](screens/4-issue.jpg)

### 4.5 Transfers (R18, R19)
Create a transfer between sites, dispatch it (stock leaves and shows as in transit), then receive it at the destination. Receiving twice is refused. Expired batches cannot be sent.

![Transfers](screens/5-transfers.jpg)

### 4.6 Counts (R23 to R25, rule 6)
Choose a site and medicine, and enter what was found for each batch. The person counting does **not** see the system figure. A difference changes stock only after approval with a reason. A store manager can approve up to 1 unit or 0.5% of the expected quantity; anything larger needs the warehouse manager or an admin.

![Counts](screens/6-counts.jpg)

### 4.7 Near expiry (R35, rule 8)
Return-to-supplier list: every batch with stock that expires within 60 days of a chosen date, with site, supplier, units and cost per pack. Printable.

![Near expiry](screens/7-near-expiry.jpg)

### 4.8 Loading the client's data (R38, R39)
The client's export (`GK_ITEM_EXPORT_19NOV.xlsx`) is loaded as a BullMQ background job. Each of the 3,214 rows is reported as loaded, loaded with a correction, or left out with a reason. Loading twice gives the same result. Cleaning rules (dates like `03/27`, packs like `STRIP OF 10`, negative quantities, schedule `Y`) are listed in the decision log.

## 5. Acceptance points (BRD section 12)

| # | Acceptance point | How it is shown |
|---|---|---|
| 1 | Another company cannot see any Greenkettle record | Tenant test: every read returns 404 |
| 2 | Counter staff cannot issue Schedule H by any route | API test + Issue screen |
| 3 | 50 simultaneous entries leave stock correct | 50-parallel test; 20-parallel issue test |
| 4 | Transfer takes the earlier expiry by itself | FEFO test + Transfers screen |
| 5 | Receipt beyond the order is refused | Receiving test + screen |
| 6 | Transfer cannot be received twice | Transfers test |
| 7 | Item file loads twice with the same result, report of 3,214 rows | Loader run twice; row report |
| 8 | Near-expiry list for a chosen date | `/reports/returns?date=` + Near expiry screen |
| 9 | Large count difference cannot be approved by a store manager | Counts test |
| 10 | Client walkthrough | At the review |

## 6. My part of the work

I (Joshi Morardas) wrote and committed most of the code from my own GitHub account, through pull requests that passed CI:

| Week | Work | Pull requests |
|---|---|---|
| 1 | Team roles and module split; project skeleton (React, Node, Docker) | #1, #2 |
| 2 | Prisma schema; login with JWT; item search; seed; staging on Render; BullMQ item loader with row report | #3, #4, #5, #6 |
| 3 | Stock ledger and tenant isolation tests with CI; receiving against purchase orders; two-step transfers; opening stock load; inventory API and screen | #7 to #12 |
| 4 | Socket.io live updates and the 50-parallel test; FEFO and expiry blocking; min stock; change request reply and decision log; counts with approval; all menu screens; Issue with Schedule H control; returns list by date; demo logins; form layout fixes on all screens | #13 to #19 |

I also replied to the client's change request (batch recall) with what changes, effort and risk; it was moved to Phase 2 because no approval came before the release date (see `docs/change-request-recall.md`).

## 7. Challenges and what I learned

- **Concurrency:** two people saving at the same moment can break stock. I learned to make the status change and the check one database step, and to lock rows when picking stock.
- **Messy client data:** the export had mixed date formats, broken barcodes, negative quantities and duplicate items. Every row had to be accounted for in the report.
- **Slow live load:** loading 3,214 rows into the live database in Singapore took about 2.5 hours, so the live site does not yet have the already-expired batches.
- **Working from a BRD:** reading requirements carefully and checking each acceptance point, not only "does the screen work".

## 8. Conclusion

StockRoom v1.0.0 gives Greenkettle one live view of stock across seven sites, with a ledger that cannot be overwritten, earliest-expiry-first picking, blocked expired stock, controlled Schedule H issues, counts with approval, and a return list. It is live on Render with a test login for every role.

**Phase 2 (next):** batch recall (the change request), Schedule H1 register, printed transfer note with barcode, store-to-store transfers, and Marathi labels.
