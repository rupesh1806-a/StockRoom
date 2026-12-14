# Transfers between sites (BRD 5.6)

## Allowed steps
DRAFT  --(dispatch)-->  DISPATCHED  --(receive)-->  RECEIVED

| From       | Action   | To         | Allowed? |
|------------|----------|------------|----------|
| DRAFT      | dispatch | DISPATCHED | yes      |
| DISPATCHED | receive  | RECEIVED   | yes      |
| DRAFT      | receive  | -          | NO (never dispatched) |
| DISPATCHED | dispatch | -          | NO (already dispatched) |
| RECEIVED   | anything | -          | NO (finished) |

## Rules
1. A transfer moves stock from one site (usually the warehouse) to another site (a store).
   Each line is a batch + quantity.
2. Create → status DRAFT. Nothing moves yet.
3. Dispatch → stock leaves the source site (TRANSFER_OUT movement, −qty).
   The source must have enough stock of that batch.
   The goods are now "in transit": not at the source, not yet at the destination.
4. Receive → stock enters the destination site (TRANSFER_IN movement, +qty).
   In transit goes down by the same amount.
5. Any illegal step is rejected by the API (409). The status check and the status change
   happen in one database step, so the same transfer cannot be received twice.
6. Both sites must belong to the user's company.
7. In transit is shown in the API: GET /api/v1/stock and GET /api/v1/transfers/:id.