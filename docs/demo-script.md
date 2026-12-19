# Demo video script (about 5 minutes)

Record the **live site** with your voice. Note the time each step appears (for the "Accepted when" proof).
Use the demo logins in the README. Keep the API tab open too.

| Time | Log in as | Show | Say |
|---|---|---|---|
| 0:00 | - | Login page | "StockRoom is the stock system for Greenkettle Pharmacy: 6 stores and 1 warehouse, one view of stock." |
| 0:20 | Admin | Dashboard | "The dashboard shows medicines, out of stock, low stock, near expiry, stock on the van and counts waiting." |
| 0:40 | Admin | Inventory: search "paracetamol", View batches | "Stock comes from the ledger. Batches are shown earliest expiry first." |
| 1:10 | Warehouse | Receiving: make a PO for 100, receive 60, then try 50 more | "Part receipts are fine. More than ordered is refused." **(acceptance 5)** |
| 1:50 | Warehouse | Transfers: WH to S01, dispatch, receive, try receive again | "The system picked the earliest batch by itself. Stock shows in transit. It can't be received twice." **(acceptance 4, 6)** |
| 2:40 | Counter staff | Issue: a normal medicine, then a Schedule H medicine | "Counter staff can issue normal medicines. For Schedule H they get: only a Pharmacist can issue." **(acceptance 2)** |
| 3:10 | Pharmacist | Issue the Schedule H medicine with prescriber details, tick "Schedule H register only" | "The pharmacist enters the prescription. It goes into the register for the inspector." |
| 3:40 | Counter staff | Counts: enter a different number | "The counter does not see the system figure." |
| 4:00 | Store manager | Counts: try to approve the big difference | "A store manager can approve only small differences." **(acceptance 9)** |
| 4:15 | Warehouse | Counts: approve with a reason | "A senior approves with a reason; only then does stock change." |
| 4:30 | Any | Near expiry: change the date | "The return list for any date, by supplier, printable." **(acceptance 8)** |
| 4:45 | Any | Open the site in a second window; issue in one, watch the other | "Stock updates on screen without a refresh." |
| 5:00 | - | GitHub Actions green, 62 tests | "Tests cover another company not seeing our data and 50 parallel entries." **(acceptance 1, 3)** |

Upload to YouTube as **Unlisted**, or Drive with **Anyone with the link**. Check the link in a private window.
