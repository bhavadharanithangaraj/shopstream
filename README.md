# ShopStream

An event-driven online shop built as **microservices**: Express + MongoDB + RabbitMQ on the back end, React + TypeScript on the front end.

A customer places an order and gets a `PENDING` answer straight away. Behind the scenes, services talk through RabbitMQ: the catalog reserves stock, the order is confirmed (or rejected), and a notification appears. Each step is built to survive crashes, retries and duplicate messages.

![Order confirmed after the stock-reservation saga](docs/screenshots/03-order-confirmed.png)

## Highlights

- **5 independent services** plus a shared package. Each service owns its own MongoDB database.
- **API gateway**: one entry point with JWT checks, rate limits, helmet, CORS and a correlation ID that follows each request through every log line.
- **RabbitMQ topic exchange**:
  - durable queues with manual acks
  - a **retry queue** (5 s delay, 3 attempts), then a **dead-letter queue**
  - publisher confirms
- **Transactional outbox**: an order and its `order.created` event are saved in one Mongo transaction, so an event is never lost and never sent for an order that doesn't exist.
- **Idempotent consumers**: every event has an `eventId`, stored in `processed_events` with a unique index. A redelivered message changes nothing.
- **Saga with compensation**: stock is reserved all-or-nothing. If an order is cancelled or can't be confirmed, the stock is released again.
- **MongoDB indexes and aggregation pipelines**: full-text product search, plus admin reports (sales per day, top products, revenue by category). `.explain()` before/after numbers are in [docs/QUERY_OPTIMISATION.md](docs/QUERY_OPTIMISATION.md).
- **120 automated tests**:
  - Jest + Supertest for every service
  - consumer tests with a mocked RabbitMQ channel
  - React Testing Library for the UI
- **Runs anywhere**: `docker compose up` starts all of it. GitHub Actions runs typecheck, tests, build and the Docker images on every PR.

## Architecture

```mermaid
flowchart LR
    U[Browser<br/>React + React Query] -->|/api + JWT| GW[api-gateway :4000]
    GW --> US[user-service :4001]
    GW --> CS[catalog-service :4002]
    GW --> OS[order-service :4003]
    GW --> NS[notification-service :4004]

    US --- DBU[(users)]
    CS --- DBC[(catalog)]
    OS --- DBO[(orders)]
    NS --- DBN[(notifications)]

    OS -. "prices at checkout (internal HTTP)" .-> CS

    subgraph MQ[RabbitMQ · topic exchange shopstream.events]
      Q1[[catalog.order-events]]
      Q2[[order.stock-events]]
      Q3[[notification.order-events]]
    end

    OS -- "order.*" --> MQ
    CS -- "stock.*" --> MQ
    Q1 --> CS
    Q2 --> OS
    Q3 --> NS
```

**The order flow:**

1. `POST /api/orders` saves the order as `PENDING`, plus an outbox row, in one transaction.
2. The outbox relay publishes `order.created`.
3. The catalog reserves stock for every item in one transaction, then emits `stock.reserved` or `stock.failed`.
4. The order service moves the order to `CONFIRMED` or `REJECTED` and emits `order.confirmed` / `order.rejected`.
5. The notification service stores a message for the customer.

The UI polls the order every 2 s while it is `PENDING`. The full sequence diagrams and design decisions are in [docs/DESIGN.md](docs/DESIGN.md).

| Folder | What it does |
|---|---|
| `packages/common` | Shared code: errors, JWT auth, zod validation, logging, correlation IDs, RabbitMQ helpers, outbox, idempotency |
| `services/api-gateway` | Routing, auth check, rate limiting, `/health` for all services |
| `services/user-service` | Sign up, log in (bcrypt + JWT), `me` |
| `services/catalog-service` | Products and categories, search, stock, stock-reservation consumer |
| `services/order-service` | Cart, orders, order state machine, saga handler, reports |
| `services/notification-service` | Turns order events into user notifications |
| `frontend` | React app for customers and admins |

## Screenshots

| Catalog | Cart |
|---|---|
| ![Catalog](docs/screenshots/01-catalog.png) | ![Cart](docs/screenshots/02-cart.png) |
| **Notifications** | **Admin dashboard** |
| ![Notifications](docs/screenshots/04-notifications.png) | ![Dashboard](docs/screenshots/05-admin-dashboard.png) |
| **Admin orders** | **RabbitMQ: queues, retry queues and DLQs** |
| ![Admin orders](docs/screenshots/06-admin-orders.png) | ![RabbitMQ](docs/screenshots/07-rabbitmq-queues.png) |

## Run it

You need Docker Desktop. Node 24 is needed only for local development.

```bash
cp .env.example .env    # then replace every placeholder with your own random values
docker compose up -d --build
```

| What | URL |
|---|---|
| Shop | http://localhost:8084 |
| API gateway | http://localhost:4000/health |
| RabbitMQ UI | http://127.0.0.1:15673 (user and password from your `.env`) |

The demo data is created on first start: 4 categories and 24 products.

| Account | Role |
|---|---|
| `alice@example.com`, `bob@example.com`, `carol@example.com` | customer, password = `SEED_CUSTOMER_PASSWORD` from your `.env` |
| `admin@shopstream.test` | admin, password = `SEED_ADMIN_PASSWORD` from your `.env` |

### Develop locally

```bash
npm install
docker compose up -d mongo rabbitmq   # only the infrastructure
npm run dev                           # all services with hot reload; the frontend runs on http://localhost:5176
```

### Test

```bash
npm test              # all workspaces: 120 tests
npm run typecheck
npm run explain -w services/order-service   # MongoDB .explain() demo: COLLSCAN vs IXSCAN
```

The tests use a fresh, random database for each test file.
- **Linux/CI:** the tests start an in-memory MongoDB replica set.
- **Windows:** if your security settings block that binary, set `MONGO_TEST_URL` in `.env` (see `.env.example`) to use the Docker Mongo instead.

## Security

- Secrets (JWT secret, internal service token, RabbitMQ and seed passwords) come only from environment variables. `.env` is git-ignored, and `.env.example` holds placeholders only.
- Passwords are hashed with bcrypt. Logins take the same time whether or not the email exists.
- JWTs are checked at the gateway and again in each service (defence in depth). Admin routes need `role=admin`.
- Service-to-service calls use a shared internal token, compared in constant time. `/internal/*` routes are not exposed by the gateway.
- Inputs are validated with zod. Error responses never leak stack traces.
- Mongo and RabbitMQ ports are bound to `127.0.0.1` only. The service containers run as non-root.

## AI-driven development

This project was built with **Claude Code** as a pair programmer, working in reviewed phases:

1. **Plan first.** Phase 1 was only a design document ([docs/DESIGN.md](docs/DESIGN.md)), approved before any code was written.
2. **One phase, one pull request.** Each phase had its own feature branch and PR (setup, users + gateway, catalog, orders + events, notifications + reports, frontend, CI + docs), with tests passing before merge.
3. **Project memory.** [CLAUDE.md](CLAUDE.md) records the architecture, commands, conventions, security rules and the definition of done, so every session follows the same rules.
4. **Reusable commands.** [.claude/commands/add-endpoint.md](.claude/commands/add-endpoint.md) gives the steps for adding an endpoint (schema → route → test → docs). [.claude/commands/test-all.md](.claude/commands/test-all.md) runs the full check.
5. **Verify, don't trust.** Every change was checked by running it: unit and integration tests, `.explain()` plans, and a full Docker end-to-end run. The screenshots for this README were taken by an automated browser. That run caught a real bug, and a regression test now covers it: after a page refresh, the first API calls went out without the login token.

## Learn more

- [docs/DESIGN.md](docs/DESIGN.md): architecture, events, data model and trade-offs
- [docs/QUERY_OPTIMISATION.md](docs/QUERY_OPTIMISATION.md): indexes and `.explain()` results
- [docs/INTERVIEW_NOTES.md](docs/INTERVIEW_NOTES.md): the key ideas explained in simple words
