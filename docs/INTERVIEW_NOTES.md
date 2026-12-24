# Interview notes: ShopStream in simple words

These notes explain the main ideas behind this project, with pointers to where each one lives in the code. Every section ends with a short answer you could give in an interview.

---

## 1. Express and middleware

**What it is.** Express is a small web framework for Node.js. A request goes through a chain of **middleware** functions. Each one gets `(req, res, next)`, does one job, and then calls `next()` to pass the request on. It can also end the request by sending a response.

**In this project** (`packages/common/src/http.ts`), the order of the chain matters:

1. `helmet()` sets safe HTTP headers.
2. `correlationId` reads or creates an `x-correlation-id` and puts it on `req` and in every log line.
3. `pinoHttp` writes one log line per request.
4. `express.json({ limit })` parses the body.
5. The routes run, guarded by `requireAuth` / `requireRole` / `validate(...)`.
6. A 404 handler catches anything not matched.
7. The **error handler** goes last. It has 4 arguments `(err, req, res, next)`, and Express sends it every error that is thrown or passed to `next(err)`. It turns zod errors into 400s, duplicate keys into 409s, and hides details of unexpected 500s.

> *"Middleware is a pipeline. I keep cross-cutting jobs like security headers, logging, auth and validation out of the route handlers. One central error handler turns every error into the same JSON shape, so clients can rely on it and internals never leak."*

---

## 2. Microservices vs a monolith

**Monolith:** one app, one database, one deploy. It is simple to build, test and debug. It is often the right choice for a small team.

**Microservices:** several small apps, each owning one business area and **its own data**. Here: users, catalog, orders and notifications, each with its own Mongo database.

| | Monolith | Microservices |
|---|---|---|
| Deploy | all at once | each service on its own |
| Scaling | the whole app | only the busy service |
| A bug crashes... | everything | one service |
| Data consistency | one DB transaction | events + eventual consistency |
| Complexity | low | high (network, retries, tracing) |

**Rule in this project:** a service never reads another service's database. It either asks over HTTP (order-service gets live prices from catalog-service at checkout) or reacts to events.

> *"Microservices buy independent deploys and scaling, but you pay with distributed-systems problems. I handled those with an outbox, idempotent consumers and a saga. For a small team I'd usually start with a modular monolith."*

---

## 3. Why a message broker (RabbitMQ)?

If order-service called catalog-service directly to reserve stock, then:
- an order would **fail whenever catalog is down**
- the customer would **wait** for every downstream step

With a broker, order-service publishes `order.created` and returns `PENDING` at once. RabbitMQ **stores** the message until catalog-service can process it. The services are **decoupled in time**: neither needs the other to be up at the same moment.

Adding a new reaction is easy. notification-service just binds its own queue to the same events, and order-service doesn't change at all.

> *"The broker turns a fragile chain of synchronous calls into independent steps. If a consumer is down, messages wait in a durable queue instead of being lost."*

---

## 4. Exchanges, queues, routing keys and acks

- A **producer** publishes to an **exchange**, never directly to a queue.
- A **queue** is bound to an exchange with a **pattern**. We use one **topic exchange**, `shopstream.events`. Routing keys look like `order.created` or `stock.reserved`, and a binding like `order.*` matches all order events.
- Each service has **its own queue**, for example `catalog.order-events` and `notification.order-events`. So **each service gets its own copy** of an event. Several instances of one service share that service's queue, and the work is split between them.
- **Durable** queues and **persistent** messages survive a broker restart.
- **Manual ack:** the consumer says "done" (`ack`) only **after** its database work has committed. If it crashes first, RabbitMQ delivers the message again. That is **at-least-once delivery**.
- **Publisher confirms:** the broker tells the publisher "I stored it". The outbox row is only marked sent after that confirm arrives.
- **Prefetch** limits how many unacked messages one consumer holds at a time.

Code: `packages/common/src/rabbit.ts` (`assertTopology`, `publishEvent`, `consume`, `handleDelivery`).

> *"Topic exchange, one durable queue per consuming service, manual ack after commit, and publisher confirms on the way in. That gives at-least-once delivery end to end."*

---

## 5. Retries and the dead-letter queue (DLQ)

Some failures are temporary (the database is busy). Others are permanent (a malformed message). For every queue `Q` we create:

- `Q.retry`: messages wait here for **5 seconds** (message TTL), then RabbitMQ dead-letters them **back to `Q`**.
- `Q.dlq`: the final parking place.

The consumer counts attempts in an `x-attempt` header:
- On an error, **attempt < 3** → send to `Q.retry`.
- On the 3rd failure, or a message that can't be parsed at all → send to `Q.dlq`.

The original message is acked either way, so the queue never gets stuck behind one bad message (a "poison message"). Someone can inspect the DLQ in the RabbitMQ UI and re-publish after fixing the bug.

> *"Retries with a delay handle temporary errors. A DLQ makes sure one poison message can't block the queue forever, and nothing is silently thrown away."*

---

## 6. Idempotency (handling duplicates safely)

At-least-once delivery means **duplicates will happen**, for example after a crash between commit and ack. So a consumer must be **idempotent**: processing the same message twice has the same effect as processing it once.

How (`packages/common/src/outbox.ts`, `markProcessed`):
1. Every event has a unique `eventId`.
2. Inside the **same transaction** as the business change (for example, decrementing stock), we check `processed_events` for the `eventId` and insert it. That collection has a **unique index** on `eventId`.
3. If the `eventId` is already there, we skip the work and just ack.

Because the check and the stock change commit together, both happen or neither does.

The same idea protects the **HTTP API**. `POST /api/orders` accepts an `Idempotency-Key` header with a unique partial index. A customer who double-clicks or retries after a timeout gets the **same order** back, not two.

> *"I made consumers idempotent by recording each eventId in the same transaction as the change, backed by a unique index. Duplicates become harmless no-ops."*

---

## 7. Transactional outbox

**The problem:** "save the order" and "publish the event" are two different systems. If we save and then crash before publishing, the order is stuck in `PENDING` forever. If we publish first and the save fails, other services react to an order that doesn't exist.

**The fix:** in **one Mongo transaction**, save the order **and** an `outbox` document describing the event. A background **relay** reads unsent outbox rows, publishes them, waits for the broker's confirm, and marks them sent. If the relay crashes, it simply sends them on the next run. That may produce a duplicate, which idempotent consumers already handle.

Note: MongoDB transactions need a **replica set**, which is why Docker runs Mongo with `--replSet rs0`.

> *"The outbox makes 'change data' and 'emit event' atomic: both are written in one local transaction, and a relay delivers the event later."*

---

## 8. Saga with compensation

There is no transaction across services. So a multi-step business process is a **saga**: a chain of local transactions linked by events. Each step has an "undo" step, called a **compensation**.

```
order.created  → catalog reserves ALL items (or none) → stock.reserved / stock.failed
stock.reserved → order CONFIRMED (or, if it was cancelled meanwhile, emit release → stock.released)
stock.failed   → order REJECTED with a reason
order.cancelled → catalog puts the stock back
```

The order's status changes go through a small **state machine** (`order-service/src/stateMachine.ts`), so an illegal move like `DELIVERED → PENDING` is refused.

> *"I used a choreographed saga. Each service reacts to events and owns its compensation, and a state machine guards every order status change."*

---

## 9. MongoDB indexes

Without an index, Mongo reads **every document** (`COLLSCAN`). With the right index, it walks a sorted B-tree (`IXSCAN`) and reads only what it needs.

Measured in this repo (`docs/QUERY_OPTIMISATION.md`, `npm run explain -w services/order-service`):
- **Without an index:** `SORT ← COLLSCAN`, **50,000 documents examined, 23 ms**.
- **With `{ userId: 1, createdAt: -1 }`:** `LIMIT ← FETCH ← IXSCAN`, **20 documents examined, 3 ms**.

Rules of thumb:
- **ESR order** for compound indexes: **E**quality fields first, then **S**ort, then **R**ange.
- A **unique** index also enforces a rule: one email per user, one reservation per order, one processed eventId.
- A **partial** index only covers some documents, for example only orders that have an idempotencyKey.
- A **text** index with weights powers product search (name counts more than description).
- A **TTL** index deletes old `processed_events` after 30 days.
- Every index slows writes a little and uses memory, so add indexes for real queries, not "just in case".

> *"I check with `.explain('executionStats')`. The goal is IXSCAN with docsExamined close to nReturned. I design compound indexes in ESR order."*

---

## 10. Aggregation pipelines

An aggregation pipeline is a list of stages. Each stage transforms the documents and passes them on, like a production line. The admin reports (`order-service/src/routes/reports.ts`) use:

- `$match`: keep only confirmed/shipped/delivered orders in the date range. It goes first, so it can use an index.
- `$unwind`: turn one order with 3 items into 3 documents.
- `$group`: sum revenue and count orders per day, product or category.
- `$sort` / `$limit`: get the top N products.
- `$project` / `$dateToString`: shape the output, for example a day like `2026-12-24`.

Days with no sales are filled with zeros in code, so the chart has no gaps.

> *"Filter early with $match so the index is used, then $unwind and $group. Money is stored as integer cents, so the sums are exact."*

---

## 11. JWT across services

- At **login**, user-service checks the password (bcrypt) and signs a **JWT** with `sub` (the user ID), `role` and an expiry. It is signed with HS256 using `JWT_SECRET`.
- The browser sends `Authorization: Bearer <token>` on every request.
- The **gateway** checks the signature and expiry first, so bad requests are rejected early. Public routes like product listing and login skip this.
- **Each service checks the token again** (`requireAuth`, `requireRole('admin')`). This is **defence in depth**: if someone reaches a service directly, it is still protected.
- A JWT is **stateless**: no session lookup is needed. The trade-off is that you can't "revoke" one before it expires, so expiry is kept short.
- **Service-to-service** calls (`/internal/...`) don't use user tokens. They use a separate `x-internal-token`, compared with `crypto.timingSafeEqual`, and the gateway never routes `/internal`.
- Secrets live only in environment variables. `.env` is git-ignored, and `.env.example` has placeholders.

> *"The gateway authenticates once for fast rejection, and services re-verify for defence in depth. JWTs keep services stateless. Internal calls use a separate shared token that never leaves the private network."*

---

## 12. Other things worth mentioning

- **Correlation ID:** one ID follows a request from the gateway through every service log line, so you can trace a request across services.
- **Validation with zod:** each request body, query and params is parsed into a typed value. Bad input returns a 400 with a message for each field.
- **Money as integer cents:** `2999`, not `29.99`, because floating-point maths loses cents.
- **Health checks:** each service has `/health`, the gateway reports on all of them, and Docker waits for "healthy" before starting the services that depend on it.
- **Testing:**
  - integration tests hit real Express apps with Supertest, against a real (test) MongoDB
  - RabbitMQ consumers are tested with a **mocked channel** to check ack/retry/DLQ decisions
  - React components are tested with React Testing Library, by what the user sees
