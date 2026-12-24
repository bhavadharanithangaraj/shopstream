Add a new REST endpoint: $ARGUMENTS

Follow these steps in order:

1. Read `docs/DESIGN.md` section 6 and `CLAUDE.md`. Decide which service owns the data, and stop and ask if it's unclear.
2. Add a zod schema in `src/schemas/` of that service for the body, query and params.
3. Add the route in `src/routes/`:
   - `requireAuth(secret)` and `requireRole(...)` where needed
   - then `validate({...})`
   - then an async handler that reads `res.locals.body`, `res.locals.query` and `res.locals.params`
   - throw `AppError` subclasses for errors
4. If the endpoint changes data that other services care about, enqueue an event through the outbox inside a transaction. Never publish directly.
5. If the gateway must route a new path prefix, add it to the gateway routes. Also check the gateway's public route list: is the endpoint public or protected?
6. Write API tests with Supertest (MongoMemoryReplSet) covering:
   - success
   - validation error (400)
   - not logged in (401)
   - wrong role (403), if relevant
   - not found (404), if relevant
7. Update the endpoint table in `docs/DESIGN.md`.
8. Run `npm run typecheck` and `npm test -w <service>` and fix everything until it's green.
9. Summarise what changed in simple words.
