# ShopStream – notes for Claude Code

ShopStream is an event-driven order platform built as TypeScript microservices: Express, MongoDB (Mongoose), RabbitMQ (amqplib), plus a React frontend.
The full design (services, events, schemas, endpoints) is in `docs/DESIGN.md`. Read it before changing behaviour.

## Architecture in one minute
- `services/api-gateway` (port 4000) is the only public API. It routes `/api/*`, checks the JWT, rate-limits, and sets helmet/CORS headers and the correlation id.
- `services/user-service` (4001, DB `users`), `catalog-service` (4002, DB `catalog`), `order-service` (4003, DB `orders`) and `notification-service` (4004, DB `notifications`).
  Each service owns its database. Never read another service's collections; use an event or the internal HTTP API.
- Events go through the topic exchange `shopstream.events`. Publishing is ALWAYS done through the transactional outbox:
  call `enqueueEvent(conn, event, session)` inside the same transaction as the change. Never call `publishEvent` from business code.
- Consumers use `consume()` from `@shopstream/common`. It gives manual ack, retry (5 s, 3 attempts) and a DLQ.
  Handlers must be idempotent: call `markProcessed(conn, event, session)` first, inside the transaction, and do nothing if it returns false.
- MongoDB runs as a single-node replica set (`rs0`) because the transactions need it.
- `packages/common` holds the shared logger, errors, auth middleware, zod `validate`, events, RabbitMQ and outbox helpers.

## Commands
| What | Command |
|---|---|
| Install | `npm install` |
| All tests | `npm test` (builds common first). On Windows start `docker compose up -d mongo` first: Smart App Control blocks the downloaded in-memory mongod.exe, so tests use `MONGO_TEST_URL` from `.env` (a random throwaway DB per test file). CI on Linux uses mongodb-memory-server. |
| One service's tests | `npm test -w services/order-service` |
| Typecheck everything | `npm run typecheck` |
| Infrastructure only | `docker compose up -d mongo rabbitmq` |
| Run services locally | `npm run dev` (reads `.env`; Mongo on localhost:27018, RabbitMQ on 5673) |
| Everything in Docker | `docker compose up -d --build`, then open http://localhost:8084 (RabbitMQ UI: http://localhost:15673) |
| Frontend dev | `npm run dev -w frontend` (port 5176, proxies `/api` to 4000) |
| Frontend tests | `npm test -w frontend` (Vitest + React Testing Library) |
| CI | `.github/workflows/ci.yml`: npm ci, typecheck, test, build, then `docker compose build` |

## Conventions
- TypeScript strict mode, CommonJS output, Node 24.
- Each service has `src/app.ts` (builds the Express app with its dependencies injected, so tests can use it), `src/server.ts` (connects and listens), and folders `routes/`, `models/`, `schemas/` and `events/`.
- Validate every request with zod through `validate({ body, query, params })` and read the parsed values from `res.locals`.
- Throw `AppError` subclasses (`NotFoundError`, `ConflictError`, ...). Never send error responses by hand; the central error handler does that.
- Money is integer cents (`priceCents`, `totalCents`).
- Logs come from pino only (no `console.log` in services). Always include `correlationId`.
- Frontend: data fetching only through the hooks in `frontend/src/api/hooks.ts` (React Query); every page handles loading, empty and error states.
- Tests: Jest + Supertest with `startTestDb/clearTestDb/stopTestDb` from `@shopstream/common/testing`. RabbitMQ is never needed in tests; use a fake channel or assert on outbox rows.
- Git: one branch per phase or feature, merged by pull request. Commit messages are in the imperative mood.

## Security rules
- Never put secrets in code, committed config, commit messages or prompts. Secrets live in `.env` (git-ignored); `.env.example` has placeholders only.
- Prices always come from catalog-service, never from the client.
- A customer may only see their own cart, orders and notifications. Return 404 (not 403) for someone else's order.

## Definition of done
1. The code compiles (`npm run typecheck`) and `npm test` is green.
2. New endpoints have API tests for success, validation failure, and 401/403 where relevant.
3. New event handlers have an idempotency test: the same event twice gives one effect.
4. `docs/DESIGN.md` is updated if behaviour, events or endpoints changed.
5. No secrets or personal data in the diff.
