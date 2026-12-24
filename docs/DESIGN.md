# ShopStream – Design (Phase 1)

ShopStream is an **event-driven order platform** built as **microservices**. It uses MongoDB, Express, React and Node.js (MERN), with RabbitMQ for messaging.
Customers browse products, fill a cart and place orders. The services agree on whether stock is available by **sending events through RabbitMQ**, not by calling each other directly.

This document is the plan: the services, the events, the data, the endpoints and the main decisions. Every new idea has a short "in simple words" note.

---

## 1. Key decisions

| Decision | Choice | Why (simple words) |
|---|---|---|
| Language | **TypeScript** everywhere | You already know TS from React. The event payloads and DTOs are typed once in `packages/common` and shared, so a renamed field is a compile error, not a 3 a.m. bug. |
| Repo layout | **npm workspaces monorepo** | One `git clone` and one `npm install` for everything, but each service still builds, tests and runs on its own. |
| Database | **One MongoDB server, one database per service** (`users`, `catalog`, `orders`, `notifications`) | "Database per service": no service reads another service's data. One server keeps the laptop happy; in production these could be separate clusters. |
| MongoDB mode | **Single-node replica set** (`rs0`) | MongoDB **transactions** only work on a replica set. We need them so "change stock + remember the event + queue the reply event" either all happen or none do. |
| Messaging | **RabbitMQ topic exchange** `shopstream.events` | Services publish facts ("order created") without knowing who listens. New listeners can be added without changing the publisher. |
| Reliable publishing | **Transactional outbox** | The event is saved in the same DB transaction as the change, then a relay sends it. So we never get "order saved but event lost". |
| Validation | **zod** | The same schema gives runtime checks and TypeScript types. (Joi only does runtime checks.) |
| Auth | **JWT (HS256)**, checked at the gateway **and** in every service | The gateway rejects bad tokens early. Each service checks again ("zero trust"), so a service is never open just because someone reached it directly. |
| Live order status | **React Query polling** (every 2 s while the order is `PENDING`) | Simple and reliable. Server-Sent Events are listed as a possible upgrade. |
| Tests | Jest + Supertest + **mongodb-memory-server** (in-memory Mongo replica set); Vitest + React Testing Library | Tests need no Docker and no real RabbitMQ. The channel is mocked in consumer tests. |

---

## 2. Services and ports

Ports are chosen so they don't clash with StoreOps, TeamChat or ResolveIQ.

| Service | Port | Database | Job |
|---|---|---|---|
| **api-gateway** | **4000** (the only public API port) | – | Routes `/api/*` to the services. Checks the JWT, applies rate limits, sets `helmet` and CORS headers, and creates the correlation ID. |
| **user-service** | 4001 (internal) | `users` | Signup, login (bcrypt + JWT), `me`, and the customer/admin roles. |
| **catalog-service** | 4002 (internal) | `catalog` | Products, categories and stock. **Consumes** `order.created` and `order.cancelled`, and **publishes** `stock.reserved`, `stock.failed` and `stock.released`. |
| **order-service** | 4003 (internal) | `orders` | Cart, orders, status changes and reports (aggregation pipelines). **Publishes** `order.*` and **consumes** `stock.*`. |
| **notification-service** | 4004 (internal) | `notifications` | **Consumes** order events and saves a notification per customer. It has a small API to list "my notifications". |
| **frontend** | 5176 (Vite dev) / 8084 (Docker, nginx) | – | React + TS app. |
| MongoDB | 27018 on the host → 27017 | – | Single-node replica set `rs0`. |
| RabbitMQ | 5673 (AMQP), **15673 (management UI)** | – | Broker. |

`packages/common` holds the shared code: the logger (pino), error classes, event names and payload types, the zod helpers, the auth middleware, the correlation-ID middleware, the error handler, and the RabbitMQ helpers (connect, publish with confirms, consume with retry/DLQ).

---

## 3. Architecture

```mermaid
flowchart LR
    U[Browser<br/>React + React Query] -->|HTTPS /api + JWT| GW[api-gateway :4000<br/>JWT check · rate limit · helmet · CORS<br/>correlation id]

    GW -->|/api/auth, /api/users| US[user-service :4001]
    GW -->|/api/products, /api/categories| CS[catalog-service :4002]
    GW -->|/api/cart, /api/orders, /api/reports| OS[order-service :4003]
    GW -->|/api/notifications| NS[notification-service :4004]

    US --- DBU[(Mongo: users)]
    CS --- DBC[(Mongo: catalog)]
    OS --- DBO[(Mongo: orders)]
    NS --- DBN[(Mongo: notifications)]

    OS -. "GET /internal/products?ids=<br/>(prices at checkout)" .-> CS

    subgraph MQ[RabbitMQ: topic exchange shopstream.events]
      direction TB
      Q1[[catalog.order-events]]
      Q2[[order.stock-events]]
      Q3[[notification.order-events]]
    end

    OS -- "order.created / order.cancelled" --> MQ
    CS -- "stock.reserved / stock.failed / stock.released" --> MQ
    Q1 --> CS
    Q2 --> OS
    Q3 --> NS
```

**Request path:** browser → gateway → service.
- The gateway adds an `x-correlation-id` header if one is missing and returns it on the response.
- Every log line in every service includes that ID. Events carry it too, so one search finds everything that happened for one click, across all services.

---

## 4. Events and the order flow

### 4.1 Event envelope (same for every event)

```json
{
  "eventId": "0b8f…uuid",
  "type": "order.created",
  "occurredAt": "2026-12-24T10:00:00.000Z",
  "correlationId": "c-7f3a…",
  "data": { }
}
```

`eventId` is the **idempotency key**: a consumer that sees the same `eventId` twice does the work only once.

### 4.2 Event list

| Routing key | Publisher | Consumers | `data` |
|---|---|---|---|
| `order.created` | order-service | catalog, notification | `orderId, userId, items[{productId, quantity}]` |
| `stock.reserved` | catalog-service | order | `orderId` |
| `stock.failed` | catalog-service | order | `orderId, reason, items[{productId, requested, available}]` |
| `order.confirmed` | order-service | notification | `orderId, userId, total` |
| `order.rejected` | order-service | notification | `orderId, userId, reason` |
| `order.cancelled` | order-service | catalog, notification | `orderId, userId, items[], stockWasReserved` |
| `stock.released` | catalog-service | (logged) | `orderId` |
| `order.status_changed` | order-service | notification | `orderId, userId, from, to` (SHIPPED, DELIVERED) |

### 4.3 Happy path and failure path

```mermaid
sequenceDiagram
    autonumber
    participant C as Customer (React)
    participant O as order-service
    participant MQ as RabbitMQ
    participant K as catalog-service
    participant N as notification-service

    C->>O: POST /api/orders (from cart)
    O->>O: transaction: save order PENDING + outbox(order.created)
    O-->>C: 201 { status: PENDING }
    O->>MQ: relay publishes order.created (publisher confirm)
    MQ->>K: order.created
    MQ->>N: order.created → "Order received"
    K->>K: transaction: check eventId not processed,<br/>decrement stock for ALL items (stock ≥ qty),<br/>save reservation + outbox(stock.reserved)
    K->>MQ: stock.reserved
    MQ->>O: stock.reserved
    O->>O: order PENDING → CONFIRMED + outbox(order.confirmed)
    O->>MQ: order.confirmed
    MQ->>N: "Order confirmed"
    C->>O: GET /api/orders/:id (polling) → CONFIRMED
    Note over K: Not enough stock? The transaction is aborted (nothing changes)<br/>and stock.failed is published → order REJECTED
```

**Order statuses:**

```
PENDING ──stock.reserved──▶ CONFIRMED ──admin──▶ SHIPPED ──admin──▶ DELIVERED
   │                           │
   ├──stock.failed──▶ REJECTED │
   └──customer cancel──▶ CANCELLED ◀──customer cancel (before SHIPPED)
```

- **Cancelling** publishes `order.cancelled`. If stock had been reserved, catalog puts it back (`stock.released`).
- If a customer cancels while the order is still `PENDING`, stock may get reserved after the cancel. In that case order-service sees `stock.reserved` for a cancelled order and publishes `order.cancelled` again, so the stock is released. This is a compensating action, the basic idea of a **saga**.

### 4.4 RabbitMQ topology (retry + dead-letter queue)

Each consumer has its own **durable queue** bound to the topic exchange, plus a retry queue and a DLQ.

```
exchange shopstream.events (topic, durable)
  ├─ catalog.order-events        binds order.created, order.cancelled
  ├─ order.stock-events          binds stock.*
  └─ notification.order-events   binds order.*

for each queue Q:
  Q.retry   durable, x-message-ttl = 5000, x-dead-letter-exchange = "" (default),
            x-dead-letter-routing-key = Q        → after 5 s the message goes back to Q
  Q.dlq     durable, no consumer                 → "parking lot" for a person to inspect
```

**How the consumer handles one message (shared `consume()` helper in common):**
1. `prefetch(10)` and **manual ack**: RabbitMQ only forgets a message after we say "done".
2. Parse the message and validate it with zod.
   - **Bad message** (it can never succeed): send it straight to `Q.dlq` and ack.
3. Run the handler.
   - **Success:** `ack`.
   - **Error** (for example, the DB is down):
     - If `x-attempt < 3`: copy the message to `Q.retry` with `x-attempt + 1`, then ack the original.
     - Otherwise: send it to `Q.dlq` with the error in a header, then ack.
4. If the service crashes before acking, RabbitMQ redelivers the message. Because of idempotency, that is safe.

**Idempotency** (the same event twice ⇒ no double reservation):
- catalog keeps a `processed_events` collection with a **unique index on `eventId`**.
- In ONE transaction it inserts the `eventId`, decrements the stock and writes the outbox event.
- A duplicate fails the unique insert (error 11000), so the handler skips the work and just acks.
- A second guard: `reservations` has a unique `orderId`, so one order can never be reserved twice, even with different eventIds.

**Publishing reliably (outbox relay):**
- Business code never publishes directly. It writes an `outbox` document inside its transaction.
- A relay loop, every 500 ms (plus right after a commit), picks unsent rows, publishes them with **publisher confirms** (the broker says "I've got it"), then marks them sent.
- If RabbitMQ is down, rows wait and are sent later. Consumers can see a duplicate (sent, but the mark-as-sent failed), and idempotency covers that.

---

## 5. MongoDB schemas and indexes

All documents have `createdAt`/`updatedAt` (Mongoose `timestamps`). Money is stored as **integer cents** (`priceCents`), so `0.1 + 0.2` rounding bugs can't happen.

### users DB
**User**
- `email`: string, required, lower-case, **unique index**
- `passwordHash`: string, `select: false` (it is never returned by default)
- `name`: string, 2–80 characters
- `role`: `'customer' | 'admin'`, default `'customer'`

### catalog DB
**Category**
- `name`: **unique**
- `slug`: **unique**

**Product**
- `name`: required, 2–120 characters
- `description`
- `priceCents`: int ≥ 0
- `categoryId`: ref Category
- `stock`: int ≥ 0
- `imageUrl`
- `active`: boolean
- Indexes:
  - `{ categoryId: 1, active: 1, priceCents: 1 }`: browse by category and sort by price
  - **text index** on `name` + `description`: search
  - `{ active: 1, createdAt: -1 }`: "newest products"

**Reservation**
- `orderId`: **unique**
- `items[{productId, quantity}]`
- `status`: `'RESERVED' | 'RELEASED'`

**ProcessedEvent**
- `eventId`: **unique**
- `type`
- `processedAt`: TTL index, 30 days

**Outbox**
- `eventId`: unique
- `routingKey`
- `payload`
- `sentAt`: null until sent
- Index: `{ sentAt: 1, createdAt: 1 }`

### orders DB
**Cart**
- `userId`: **unique**
- `items[{productId, quantity}]`
- Prices are NOT stored in the cart; they are read at checkout.

**Order**
- `userId`
- `items[{productId, name, categoryName, unitPriceCents, quantity}]`: a snapshot taken at checkout, so later price changes don't rewrite history
- `totalCents`
- `status`
- `statusHistory[{status, at, reason?}]`
- `idempotencyKey`
- Indexes:
  - `{ userId: 1, createdAt: -1 }`: "my orders", newest first. **This is the `.explain()` demo**: COLLSCAN + in-memory SORT before the index, IXSCAN after.
  - `{ status: 1, createdAt: -1 }`: admin list filtered by status
  - `{ createdAt: 1, status: 1 }`: reports by date range
  - `{ userId: 1, idempotencyKey: 1 }` **unique, partial**: a double-click on "Place order" creates only one order

**ProcessedEvent** and **Outbox**: same as in catalog.

### notifications DB
**Notification**
- `userId`
- `eventId`: **unique** (idempotent)
- `type`
- `title`
- `message`
- `orderId`
- `read`: boolean
- Index: `{ userId: 1, createdAt: -1 }`

### Reports (aggregation pipelines, order-service)

Only orders that count as sales are included: `CONFIRMED`, `SHIPPED` and `DELIVERED`.

| Report | Pipeline (short) |
|---|---|
| Sales per day | `$match` date range + status → `$group` by `$dateTrunc(day)` with sum of `totalCents` and count → `$sort` |
| Top products | `$match` → `$unwind: "$items"` → `$group` by productId with sum of quantity and of revenue (`unitPrice × qty`) → `$sort` revenue desc → `$limit 5` |
| Revenue by category | `$match` → `$unwind` → `$group` by `items.categoryName` → `$sort` |

`npm run explain -w order-service` prints the `.explain("executionStats")` output for "my orders" without and with the index. The result is written up in `docs/QUERY_OPTIMISATION.md`.

---

## 6. Endpoints (through the gateway, all under `/api`)

Errors use one JSON shape everywhere: `{ "error": { "code": "VALIDATION_FAILED", "message": "...", "details": [...] }, "correlationId": "..." }`.

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/auth/signup` | public | `{name, email, password}`. Creates a customer and returns `{token, user}`. Rate limit: 10/min/IP. |
| POST | `/auth/login` | public | `{email, password}` → `{token, user}`. Gives the same 401 for a wrong email and a wrong password. Rate limit: 10/min/IP. |
| GET | `/users/me` | logged in | Current user. |
| GET | `/categories` | public | |
| POST | `/categories` | admin | |
| GET | `/products?search=&category=&minPrice=&maxPrice=&sort=price\|-price\|newest&page=&limit=` | public | Paginated: `{items, page, limit, total}`. |
| GET | `/products/:id` | public | |
| POST | `/products` | admin | zod-validated |
| PATCH | `/products/:id` | admin | Name, price, active, etc. |
| PATCH | `/products/:id/stock` | admin | `{stock}` or `{adjustBy}`, with an atomic `$inc` and a guard against going below 0 |
| GET | `/cart` | customer | Cart with live prices from catalog |
| PUT | `/cart/items/:productId` | customer | `{quantity}`; 0 removes the item |
| DELETE | `/cart` | customer | Empties the cart |
| POST | `/orders` | customer | Header `Idempotency-Key`. Checks out the cart and returns **201** `{status: "PENDING"}`. |
| GET | `/orders` | customer: own orders; admin: all (`?status=&page=`) | |
| GET | `/orders/:id` | owner or admin | Used for status polling |
| POST | `/orders/:id/cancel` | owner | Allowed before SHIPPED; otherwise 409 |
| PATCH | `/orders/:id/status` | admin | `{status: "SHIPPED" \| "DELIVERED"}`, following the state machine |
| GET | `/reports/sales-per-day?from=&to=` | admin | |
| GET | `/reports/top-products?from=&to=&limit=` | admin | |
| GET | `/reports/revenue-by-category?from=&to=` | admin | |
| GET | `/notifications` | logged in | Own notifications, newest first |
| PATCH | `/notifications/:id/read` | owner | |
| GET | `/health` | public | On every service. The gateway one also reports the downstream services. |

**Internal (not routed by the gateway):** `GET catalog:4002/internal/products?ids=…`, used by order-service at checkout. It needs the `x-internal-token` header.

---

## 7. Express middleware order (each service)

```
helmet → cors (gateway only) → correlationId → requestLogger (pino-http)
  → express.json({ limit: '100kb' }) → rateLimit (gateway)
  → routes [ requireAuth → requireRole('admin') → validate(zodSchema) → handler ]
  → notFound → errorHandler (maps AppError / ZodError / Mongo 11000 to JSON; 500 hides details)
```

*In simple words:* middleware is a chain of small functions. Each one looks at the request, may change it or reject it, and calls `next()` to pass it on. The error handler sits at the end and catches anything thrown.

---

## 8. Frontend

React 19 + TypeScript + Vite, React Router, TanStack React Query, Tailwind CSS and Recharts.

| Route | Who | Screen |
|---|---|---|
| `/login`, `/signup` | public | Forms with validation messages |
| `/` and `/products/:id` | everyone | Product grid with search, a category filter and sorting; product detail with "Add to cart" |
| `/cart` | customer | Change quantities, see the total, "Place order" |
| `/orders`, `/orders/:id` | customer | List; detail with a **live status timeline** (polling while PENDING) and Cancel |
| `/notifications` | customer | Bell icon with an unread count |
| `/admin/products` | admin | Table, create/edit form, stock adjust |
| `/admin/orders` | admin | All orders, filter by status, mark Shipped/Delivered |
| `/admin/dashboard` | admin | Sales per day (line chart), top products, revenue by category (bar chart) |

Every page has **loading** (skeleton), **empty** ("No orders yet") and **error** ("Couldn't load… Retry") states. `RequireAuth` and `RequireRole` route guards are used. The token is kept in memory plus `localStorage`; a 401 logs the user out.

---

## 9. Security

- Passwords are hashed with bcrypt (cost 12). The JWT has a 1 h expiry and contains `sub`, `role` and `email`.
- Secrets (`JWT_SECRET`, `INTERNAL_TOKEN`, RabbitMQ and Mongo passwords) live only in `.env`, which is git-ignored. `.env.example` has placeholders only.
- Only the gateway and the frontend are published ports in Docker. The services sit on the internal network.
- Prices always come from catalog, never from the browser. Order access is checked by owner, so a customer gets 404 for someone else's order.
- Rate limits: 300 requests/min/IP in general, and 10/min on the auth routes.

---

## 10. Testing plan

| Layer | Tool | Examples |
|---|---|---|
| Unit | Jest | Order state machine, price/total maths, the consumer retry-or-DLQ decision, the JWT helper |
| API | Jest + Supertest + mongodb-memory-server (replica set) | Signup/login, 401/403 per role, product CRUD and validation, cart → order → 201 PENDING, idempotency key |
| Consumer | Jest with a **mocked amqplib channel** | `order.created` → stock decremented and `stock.reserved` queued; the **same event twice → stock decremented once**; not enough stock → `stock.failed` with nothing changed; handler throws → message goes to `.retry`, and on the 3rd attempt to `.dlq` |
| Gateway | Supertest, with the services stubbed | Missing/bad JWT → 401, rate limit → 429, correlation ID passed through |
| Frontend | Vitest + React Testing Library | ProductCard add-to-cart, Cart totals, OrderStatus timeline, RequireRole redirect, error/empty states |
| CI | GitHub Actions | `npm ci` → lint/typecheck → all workspace tests → frontend build. Runs on every push and PR. |

---

## 11. Repository layout

```
shopstream/
├── packages/common/          logger, errors, events, auth, rabbit helpers, validate
├── services/
│   ├── api-gateway/
│   ├── user-service/
│   ├── catalog-service/
│   ├── order-service/
│   └── notification-service/
├── frontend/
├── docs/  DESIGN.md · INTERVIEW_NOTES.md · QUERY_OPTIMISATION.md
├── .claude/commands/  add-endpoint.md · test-all.md
├── docker-compose.yml · .env.example · CLAUDE.md · README.md
└── .github/workflows/ci.yml
```

Each service follows the same shape: `src/app.ts` (builds the Express app, so tests can use it), `src/server.ts` (connects and listens), `src/routes`, `src/models`, `src/schemas`, `src/events`, and `test/`.

**Git workflow:** each phase gets its own branch (`phase-2-setup`, …), opens a pull request into `main`, runs CI, and is merged. Seed data: 1 admin, 3 customers, 4 categories and ~24 products, loaded by `npm run seed`. Demo passwords come from `.env`.

---

## 12. Phases

1. **Plan** (this document)
2. Setup: monorepo, Docker Compose (Mongo replica set + RabbitMQ), `packages/common`, `CLAUDE.md`, `.claude/commands`
3. user-service + api-gateway
4. catalog-service
5. order-service + RabbitMQ events (outbox, retry, DLQ, idempotency)
6. notification-service + reports + `.explain()`
7. React frontend
8. CI, README with screenshots, INTERVIEW_NOTES
