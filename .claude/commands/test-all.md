Run every test in the repo and fix failures until everything is green.

1. `npm install` (only if dependencies changed).
2. `npm run typecheck`. Fix type errors first.
3. `npm test`. It builds `@shopstream/common`, then runs each workspace's tests (backend Jest + Supertest, frontend Vitest).
4. For each failure:
   - Read the failing assertion and the code under test.
   - Decide whether the code or the test is wrong. Don't weaken a test just to make it pass.
   - Fix it, then rerun only that workspace: `npm test -w services/<name>` or `npm test -w frontend`.
5. Repeat until `npm test` passes completely, then run it once more from the root.
6. Report:
   - the number of tests per workspace
   - what was broken and how you fixed it
   - anything still flaky or skipped (and why)
