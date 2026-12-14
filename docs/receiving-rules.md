# Receiving against a purchase order (BRD 5.5)

## Rules
1. A purchase order (PO) has lines: item + quantity ordered.
2. Part receipts are allowed. Each receipt adds to "received so far" on the line.
3. Open quantity = ordered − received so far.
4. If received so far + this receipt > ordered → the API rejects it (R16).
5. Batch number and expiry are required on every received line (R17).
6. Every receipt creates a RECEIPT stock movement (+qty) in the ledger.
   Stock is never edited directly.
7. All checks run on the server, inside one database transaction.

## Example
- PO line: Paracetamol 500mg, ordered 5
- Receipt 1: 3 units → saved, received 3, open 2
- Receipt 2: 3 units → rejected (3 + 3 = 6 > 5)
- Receipt 3: 2 units → saved, received 5, open 0