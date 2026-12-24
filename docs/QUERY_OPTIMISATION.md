# Query optimisation: "my orders" with `.explain()`

## The query

`GET /api/orders` for a customer runs:

```js
db.orders.find({ userId: "..." }).sort({ createdAt: -1 }).limit(20)
```

In words: "this customer's 20 newest orders". It runs on every visit to the Orders page, so it must stay fast as the collection grows.

## How it was measured

`npm run explain -w order-service` (needs `docker compose up -d mongo`):
1. Fills a throwaway database with **50,000 orders from 500 customers** (100 orders each).
2. Runs the query with `.explain("executionStats")`, MongoDB's report of how it actually ran the query.
3. Creates the index and runs the query again.

## Result (measured on the Docker MongoDB 8, laptop)

| | Plan | Docs returned | Docs examined | Index keys examined | Time |
|---|---|---|---|---|---|
| **Without index** | `SORT ← COLLSCAN` | 20 | **50,000** | 0 | 23 ms |
| **With `{ userId: 1, createdAt: -1 }`** | `LIMIT ← FETCH ← IXSCAN` | 20 | **20** | 20 | 3 ms |

## What the plan words mean

- **COLLSCAN** (collection scan): MongoDB reads **every** document and keeps the ones for this user. The work grows with the size of the whole collection, not with the size of the answer.
- **SORT**: the matching documents are then sorted **in memory**. MongoDB has a memory limit for this, so big sorts get slower or fail.
- **IXSCAN** (index scan): MongoDB walks the index, a sorted list of `(userId, createdAt)` pairs. All of one user's entries sit next to each other, already newest-first.
- **FETCH**: it loads only the documents the index pointed to.
- **LIMIT**: it stops after 20. Because the index is already in the right order, there is **no SORT stage at all**.

## Why this exact index

- **Equality first, then sort:** `userId` (an exact match) comes first and `createdAt` (the sort) second. This is the ESR rule: **E**quality, **S**ort, **R**ange.
- **The direction matches the sort** (`createdAt: -1`), so the index can be read straight through. A `{ createdAt: 1 }` direction would still work, because MongoDB can read an index backwards, but matching it keeps the intent obvious.
- An index on `userId` alone would remove the COLLSCAN, but it would still need an in-memory SORT of all 100 of the user's orders.

## The cost of an index

Every index makes writes slightly slower, because each insert also updates the index, and it uses disk and RAM.

That's why only indexes that real queries use are defined (`services/order-service/src/models/order.ts`):

| Index | Used by |
|---|---|
| `{ userId: 1, createdAt: -1 }` | Customer "my orders" (this page) |
| `{ status: 1, createdAt: -1 }` | Admin order list filtered by status |
| `{ createdAt: 1, status: 1 }` | Reports: `$match` on a date range + sales statuses, the first stage of every pipeline |
| `{ userId: 1, idempotencyKey: 1 }`, unique + partial | Stops a double-clicked "Place order" from creating two orders |
