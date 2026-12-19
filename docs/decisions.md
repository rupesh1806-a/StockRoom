# Decision log

Short notes on choices we made, and why.

| Date | Decision | Why |
|---|---|---|
| 8 Dec | Stock is never edited. Every change is a new row in the ledger (StockMovement), and stock = sum of rows. | Client brief: every change must show who and when. Nothing is lost. |
| 8 Dec | Every query is filtered by the company from the login token. Another company's record gives 404. | One system holds many companies safely. |
| 12 Dec | Opening stock has no supplier batch number, so it gets one from the expiry date: `OPEN-YYYY-MM-DD`. | The client's item file gives expiry dates only. |
| 12 Dec | QTY columns are read as given in each column, as packs, and stored in the smallest unit (18.5 strips of 10 = 185 tablets). | BRD rule 1: keep stock in the smallest unit. Mentor: take QTY as given in the column. |
| 12 Dec | Negative QTY values are loaded as 0, and noted in the import report. | BRD rule R11: stock can never go below zero. |
| 12 Dec | Schedule value 'Y' is treated as Schedule H until the client confirms. | Safer to block than to allow by mistake. |
| 14 Dec | Receiving cannot go over the ordered quantity (checked in one database step). | Stops double receipts when two people save at once. |
| 17 Dec | Transfers pick batches by FEFO (earliest expiry first) when only the medicine is given. | Client rule: stock leaves earliest-expiry first. |
| 17 Dec | Expired batches are blocked at transfer create and again at dispatch. | BRD rule R29: expired stock cannot be issued or sent. |
| 19 Dec | Expired stock from the item file is now loaded, but stays blocked. | Mentor: load it. The client can see it and return it to the supplier. |
| 19 Dec | Each medicine has an optional minimum stock that staff can set. Below it = Low stock. | Mentor: "it can be variable as per user". The file has no minimum values. |
| 19 Dec | Store names stay S01 to S06. The admin can rename them later. | Mentor: "you can add logic according to you". |
| 19 Dec | Batch recall change request moves to Phase 2. | No approval by the 18 Dec date in our reply; keeps the 25 Dec release safe. See change-request-recall.md. |