# AGENTS.md

Persistent notes for anyone (human or AI) working in this repository. Keep it
current: where this file and the code disagree, trust the code and update this
file.

## Layout

- `afrinov-platform/` — npm workspaces monorepo. **All installs and scripts run
  from here**, not from the repository root. `packages/` is declared in
  `workspaces` but does not exist yet.
  - `apps/backend/` — Fastify 5 REST API, Prisma 7, PostgreSQL 16, Zod, Vitest.
  - `apps/frontend/` — React SPA (Vite, Tailwind CSS 4), Vitest and Playwright.
- `.github/workflows/` — CI: `backend-ci.yml`, `frontend-ci.yml`,
  `security-ci.yml`, `codeql.yml`, `docs-ci.yml`. Backend and Frontend CI run
  on every pull request so their checks can be required on `main` (GATE-02):
  never put a `paths:` filter on their `pull_request` trigger. A new job there
  `needs: changes` with the same `if:` as its neighbours, and a name no other
  job in any workflow has (`Backend: …`, `Frontend: …`), since required checks
  match by name; then add it to the required checks
  (`docs/engineering/CI_CD_ARCHITECTURE.md`, "Branch protection").
- `afrinov-docs/docs/` — the specification set.
- `docs/README.md` — documentation index. `task_context.md` — orientation.

## Runtime and toolchain

- **Node 24** is the supported runtime (local, CI, and the backend Docker image
  all use it). There is no `.nvmrc` or `engines` field; the pin lives in
  `.github/workflows/*.yml` and `apps/backend/Dockerfile`.
- TypeScript 6, ESLint 9 (flat config), Vitest 5.

## Install and verify

```sh
cd afrinov-platform
npm ci                 # install from the workspace-root lockfile

npm run typecheck      # both workspaces
npm run lint           # both workspaces
npm test               # both workspaces (backend 1731, frontend 1961)
npm run build          # both workspaces
```

Counts are a guide, not a contract; they move with every feature. Run
`npm test` and read the totals rather than trusting the numbers here.

To check that balances and issued stock add up in a database, run
`npm run check:issued-stock --workspace=@afrinov/backend` (read-only).
To see how a database's units of measure map onto the list, and which counted
items hold part of a unit, run `npm run check:units --workspace=@afrinov/backend`
(read-only; works before and after the units migration).
To see how Materials adds up against Stock and Tools, run
`npm run check:catalogue --workspace=@afrinov/backend` (read-only).
To confirm each item's active flag agrees with its status record, and list
inactive items still holding stock, run
`npm run check:item-status --workspace=@afrinov/backend` (read-only).
To see how slips were confirmed by the people collecting them, and which still
wait, run `npm run check:receipts --workspace=@afrinov/backend` (read-only).
To measure a running API against the performance targets (QA-08,
`docs/engineering/QUALITY_GATES.md`), run
`npm run check:performance --workspace=@afrinov/backend` with `PERF_API_URL`,
`PERF_EMAIL` and `PERF_PASSWORD` set (read-only; `--writes` only on a stack
that is deleted afterwards, with `PERF_THROWAWAY_DATABASE=yes`). A change to a
target goes in `src/shared/performance-targets.ts` and that page together.

Integration tests need a real Postgres and a throwaway database. See
`apps/backend/README.md` ("Running it locally") and `.github/workflows/backend-ci.yml`
for the exact environment (`DATABASE_URL`, `JWT_SECRET`, `SEED_ADMIN_PASSWORD`),
then `npm run test:integration --workspace=@afrinov/backend`.

## Engineering assurance

`docs/engineering/` documents how this repository is verified and released:
quality gates, security controls, database assurance, CI/CD architecture, the
risk register and the exceptions register. Read `docs/engineering/README.md`
before changing CI, migrations, authentication or authorization. Two rules from
there matter day to day:

- **Do not add a `gitleaks` allowlist entry for a real secret.** The repository
  is public. Rotate first, then record it in `docs/engineering/EXCEPTIONS.md`.
- **A migration that matches `schema.prisma` is enforced by CI.** A change to
  `prisma/schema.prisma` without a matching migration fails the `migration-drift`
  job in `backend-ci.yml`. Use `npx prisma migrate diff --from-config-datasource
  --to-schema prisma/schema.prisma --script --exit-code` locally to check.

## Dependency upgrades

Prefer staged upgrades and keep typecheck/lint/tests/build green at each step:

1. In-range patch/minor bumps first (`npm update`, or pin explicitly).
2. Majors one at a time, committed separately.
3. Verify from a **clean `npm ci`**, not just the existing `node_modules`.

### npm 11 `allowScripts`

The root `package.json` has an `allowScripts` allowlist for packages whose
install scripts may run. The keys are **version-pinned** (`pkg@x.y.z`). When a
listed package changes version, the entry goes stale and a fresh `npm ci`
reports the script as unreviewed — for Prisma this silently skips the engine
download. After bumping a listed package, run `npm install-scripts ls` and
update the pins.

### Held back (blocked upstream, do not bump without a peer release)

- **ESLint 10** — `eslint-plugin-react@7` peers `eslint` at `^3 … ^9.7`; there
  is no ESLint 10 release of that plugin yet.
- **TypeScript 7** — `typescript-eslint@8` peers `typescript` at `>=4.8.4
  <6.1.0`. Move both together once typescript-eslint supports TS 7.
- **Prisma 8** — only `8.0.0-rc.*` prereleases exist; stay on 7.x.
- **`@types/node`** — track the Node major (currently `^24`), not npm `latest`
  (`26.x`), so types match the runtime.
- **`pg` 9** — `pg` comes only through `@prisma/adapter-pg`. Prisma runs parts
  of one query side by side on an interactive transaction's single connection;
  `pg` 8 queues them and warns ("Calling client.query() when the client is
  already executing a query"), and `pg` 9 drops that queueing. Never add an
  override that lifts `pg` to 9. On each Prisma upgrade, run
  `npx cross-env NODE_OPTIONS=--trace-deprecation npm run test:integration --workspace=@afrinov/backend`
  and check whether the warning has gone. `src/db/pg-hold.test.ts` fails if
  `pg` 9 is installed, so `pg` 9 can't arrive unnoticed; the trace check on an
  upgrade is still yours to run (RE-01).

Re-check these with `npm outdated --workspaces --long` before assuming they are
still blocked.

### Security overrides

`overrides` in the root `package.json` patch transitive dependencies that an
upstream release still pins. Fix an audit finding with a scoped, exact-version
override or an in-range bump, never `npm audit fix --force` (it proposed
downgrading Prisma to 6.x). After changing an override, run `npm update <pkg>`
so the lockfile picks it up, then verify from a clean `npm ci`.

- **`@prisma/config` → `effect` 3.22.4** — GHSA-7589-6fvf-x4pw (ReDoS, high);
  prisma 7.10.1 pins `effect` 3.20.0. Remove once a prisma release depends on
  `effect` ≥ 3.22.1 (`npm view @prisma/config@latest dependencies.effect`).
- **`prisma` → `mysql2` 3.26.1** — GHSA-f763-mv98-7rv9 (SQL injection under
  `NO_BACKSLASH_ESCAPES`, high); prisma 7.10.1 pins `mysql2` 3.24.4 and no
  3.24.x is patched. We use PostgreSQL, so the CLI never runs it; 3.26.1 is
  what the next Prisma major asks for. Remove once a prisma 7 release depends
  on `mysql2` ≥ 3.25.0 (`npm view prisma@7 dependencies.mysql2`: its last line is the newest
  7.x; `latest` is the 8.0 release candidate).
- **`exceljs` → `unzipper` 0.12.5 and `glob` 14.0.8** — GHSA-2756-j7rr-9464 (zip
  slip, high) and GHSA-c6wh-w8c3-cv3g (moderate); exceljs 4.4.0 asks for
  `unzipper` ^0.10 and, through `archiver` 5, `glob` 7. Remove each once an
  exceljs release no longer needs it.

### API conventions introduced by the current majors

Use these forms; the older spellings still work but are deprecated or removed.

- **Zod 4** — use the top-level validators, not the string-method forms:
  `z.email()`, `z.uuid()`, `z.iso.datetime()` (was `z.string().email()`,
  `z.string().uuid()`, `z.string().datetime()`). They chain the same
  (`.optional()`, `.nullable()`, `.max()`). `.openapi({…})` still comes from
  `extendZodWithOpenApi`.
- **React 19** — components take `ref` as a normal prop. Declare `ref?: Ref<T>`
  on the props interface instead of wrapping in `forwardRef`; do not
  `import * as React`.
- **Vitest 5** — `singleFork` is gone; use `fileParallelism: false` (plus
  `isolate: false` where a shared real-database state must persist).
- **Vite 8** — config imports of local TypeScript modules need the explicit
  `.ts` extension.

## Notes

- **Error handling has one entry point per side.** The backend answers every
  non-2xx through `toErrorEnvelope` (`src/shared/errors.ts`) — do not hand-build
  an error body. The frontend decides what a user reads in
  `src/lib/errorPresentation.ts`; `api/client.ts` also substitutes its own copy
  for any non-domain server message at the boundary, so a screen that renders
  `err.message` cannot leak server text. Never render a raw exception message.
  See `afrinov-docs/docs/12-operations/error-handling.md` and
  `afrinov-docs/docs/08-api/error-model.md`.
- **Read a query parameter through a check before it reaches Prisma.** A list
  route that reads `?limit` by hand uses `pageLimit(raw, max)`
  (`src/shared/paging.ts`), never `Number(q['limit'])`: `abc` became `take: NaN`
  (a 500) and `-1` the oldest rows. An enum filter is checked against its list
  first (as `GET /settings?category` is against `SETTING_SECTIONS`): a raw query
  string passed straight to a Prisma enum goes through `enumFilter(raw, Enum,
  name)` (`src/shared/query-filters.ts`), never `as Prisma.…WhereInput['type']`;
  a route that parses its query with a Zod schema uses `z.enum` there instead
  (as `/reports/inventory` does).
  A path parameter arrives decoded: never `decodeURIComponent` it again (a
  `%` in a project number was a 500, and `%2541` read another project, past
  the client fence, QA-02); only code that reads the raw path decodes, once.
  Prisma's refusal of an unknown enum value has no error code, so it was a 500
  logged as a defect (TD-029); `integration/query-filters.real-http.test.ts`
  lists the routes. A test fixture uses real enum values: the in-memory fakes
  accept any string, PostgreSQL does not.
- **A failed refresh keeps data only for availability failures.** `useApi`
  marks `stale` for `SERVICE_UNAVAILABLE`/`NETWORK_ERROR`/`TIMEOUT`; `FORBIDDEN`
  and `UNAUTHENTICATED` clear it, so a permission loss is never shown as "here
  is the old copy". `usePagedList` forwards `stale`, and one stale source must
  not mask a hard failure in another required list on the same page.
- **Never auto-retry a mutation.** A timed-out or dropped write is
  `OUTCOME_UNKNOWN` (check the record, then retry), not a retryable read
  timeout. Error toasts are capped at three so an outage cannot fill the
  screen.
- **Inventory mutations are retry-safe through an idempotency key.** The
  frontend mints one `Idempotency-Key` per logical submission
  (`src/lib/idempotency.ts`) and reuses it across retries; the backend stores
  it in `idempotency_keys` inside the same transaction as the movement
  (`src/shared/idempotency.ts`), so a retry replays the first response instead
  of posting twice. The key is scoped by actor, route *and* concrete path, so
  the same key on a different record is a `CONFLICT`, not a replay. Wire new
  mutation forms through `useIdempotencyKey` and rotate the key only after a
  confirmed success — never after an `OUTCOME_UNKNOWN` failure. Creating a
  supplier, purchase order or RFQ takes a key too (ADR-042): a create service
  called from `idempotentMutation` takes the transaction it is given.
- **Quantities follow the item's unit.** Units live in `units_of_measure`;
  a COUNTED unit (each, pair, box) takes whole numbers, a MEASURED one (m, kg, l)
  up to 4 decimals. Every service that takes a quantity a person typed calls
  `checkWholeUnits` (`src/shared/units.ts`) inside the transaction that
  writes; figures the system works out are not checked again. Where something
  is left to close off (owed on an order line, out on an issue or a tool loan),
  pass it as the `remainder`, with the lines taking from it in one `group`
  (`fitsRemainder`): each is whole, except one may carry exactly the
  remainder's part-unit, so stock booked in part-units before the rule can be
  finished and none is started. `checkWholeUnits` holds the items' rows
  `FOR SHARE`, and a change to a counted unit takes them `FOR UPDATE`, so the
  two can't interleave. On the frontend, use `QuantityInput` and
  `parseQuantity` (`src/lib/quantity.ts`, with the same `remainder` option),
  never `type="number"`, for a stock quantity. A new spelling of a unit goes in
  `UNIT_ALIASES`.
- **A pack is a view of the unit, never a unit (ADR-048).** An item counted in
  packs (a 5 l tin) is kept in its measured unit with `pack_size` and
  `pack_label`; stock, issues, counts and the whole-unit rule stay in the unit,
  and screens show the packs beside it (`src/lib/packs.ts`). A pack needs both
  fields, a size above 0 (both also checked by the database) and a measured
  unit (checked by `checkPack` and the import, not the database, like the
  whole-unit rule). The import
  multiplies workbook counts by the size and divides the price. What it keeps
  of the workbook goes in `material_codes`, `location_aliases` and
  `data_exceptions`; a data exception is only added, then CONFIRMED or FIXED
  with `resolved_at`, and never deleted. The app closes one only through
  `PATCH /data-exceptions/:id` (`DataExceptionService.resolve`), once, for
  whoever holds `manage:data_exceptions`; the Data to check page lists them.
- **Stock never goes below zero: lock, then read (ADR-047).** A path that moves
  stock takes `lockInventoryBalances` for every balance it touches *before*
  reading any of them, then checks, writes the ledger line and calls
  `recomputeBalance`; a reading taken before the lock is stale and passes a
  check it shouldn't. `inventory_balances` has a `CHECK (quantity >= 0)`
  behind it, answered as 422 `INSUFFICIENT_BALANCE` and logged as
  `stock-floor-refused`, a defect. A new file that writes the ledger with a
  direct Prisma call or raw SQL fails `ledger-writers.test.ts` until it is
  added there. That guard works file by file, so a new path in a file already
  listed passes it whether or not it locks: follow the order by hand and give
  it a race in
  `integration/stock-floor-races.real-http.test.ts` with `overlapping`
  (`integration/helpers.ts`), not a bare `Promise.all`. A migration's
  rollback goes in `prisma/rollbacks/` and is tested inside an undone
  transaction. The CHECK can't see a balance that differs from its ledger,
  so the backend reconciles once a day (`stock-reconciliation.ts`, records in
  `stock_reconciliation_runs`, logs `ledger-drift`, Dashboard card for
  Admins); an integration suite that leaves figures not adding up fails
  `stock-reconciliation.real-http.test.ts`.
- **Materials counts items; Stock counts lines.** A line is an item at a location,
  so an item in two places is two lines, and an item never received has none.
  Tools lists active tools only. A tool with every one out on loan is in stock
  (pass `onLoan` to `stockStateOf`). Materials and an item need `view:reports`;
  a new item's SKU is refused if another item has it in any capitals, under
  `lockMaterialSkus`, which `MaterialService.create` and the opening-balance
  import take; a new path that adds items takes it too (the seed's fixed demo
  SKUs don't; the database's index is exact, so rows from before the rule
  aren't checked). Don't add these totals together, and don't count
  items on a page: `catalogueTabOf`, `stockStateOf` and `summarise`
  (`src/modules/inventory/catalogue.service.ts`) are the one definition, read by
  `GET /materials/summary` and `check:catalogue` (ADR-031). The Tools tab is a
  view: `sectionOf` still puts tools in Stores for orders and stock rules.
- **Inactive means nothing moves.** An item's status changes only on
  `PATCH /materials/:id/status`, with a reason, and is a row of its own on
  Movements with no quantity, never a ledger line. It is deactivated only when
  clear, with no override: no stock, no tool on loan, no adjustment waiting, no
  order still owing. A new path that moves stock calls `checkMaterialActive`
  after its balance lock: it holds the item's row, so a deactivation waits for
  the movement or the movement is refused (ADR-033).
- **Locations and projects close only when clear (ADR-038).** A location is
  deactivated only with no stock, no tool out from it, no adjustment waiting
  and not where project deliveries go; a project is completed or cancelled
  only with no open order, open RFQ, tool on loan or waiting write-off.
  `checkLocationActive` holds the location's row `FOR SHARE` and
  `checkProjectTakesIssues` the project's; a new path that moves stock onto a
  location, or works for a project, uses them so a close can't slip past it.
  A project's status decides `active` (Completed and Cancelled are inactive),
  enforced by a database check: never set `active` on its own. A project's own
  manager, or whoever holds `close:project`, closes, reopens (with a reason,
  kept as a `REOPEN` audit entry), archives or hands it on without
  `manage:projects`, and changes nothing else (`assertManagerOrEditor`); a
  completed project isn't archived. Each is decided from the row held by
  `lockProject`, never a reading taken before it. Its code
  is unique in any capitals under the `afrinov:project-code` lock, and its
  manager is an active person, never a client's (`checkManager`).
  A location is deleted only when no restricting record uses it (aliases go
  with it, a data exception lets go): `dependencyCounts` lists
  every table with a restricting key to locations, so a new one goes there
  too, or its rows turn a refused delete into a database error. Deleting holds
  the row `FOR UPDATE` before reading the project-deliveries setting, which
  Settings holds `FOR SHARE` while naming it. A location's name and code are
  unique in any capitals under the `afrinov:location-tree` lock (no
  migration: the database's indexes are exact). How much each place holds
  goes only to `view:reports` (`LocationReader`), cut on the server.
- **An adjustment's reason sets its sign.** Damage, loss and scrap only remove
  stock, Found only adds it, Other goes either way; Found and Other need a note
  (`checkRequestedAdjustment`). The API still takes the signed quantity.
- **One adjustment of a stock waits at a time.** A manual adjustment, like a
  stock count, takes the balance lock and is refused while any adjustment of
  that material, location and project stock is waiting for approval; approving
  both would correct the same difference twice.
- **An adjustment sent back for changes is still open (ADR-044).** An approver
  approves, rejects or sends a waiting adjustment back
  (`CHANGES_REQUESTED`); whoever asked amends it and sends it again
  (`WriteOffApprovalService.resubmit`), and it always waits for approval again.
  A check for a waiting adjustment uses `OPEN_ADJUSTMENT_STATUSES`
  (`write-off-requests.ts`), never `PENDING` alone, and every step of a
  request goes through `recordRequestEvent`, which keeps the request as it
  stood: the rows of `adjustment_request_events` are only added. Whoever
  asked withdraws their own (`WITHDRAWN`); `REJECTED` is only someone else's
  decision, so never show a withdrawal as a rejection.
- **A tool's write-off is an adjustment request like any other (ADR-045).**
  Lost on loan (`ToolLoan`) or held for repair (`ToolRepair`), it goes
  through the same steps; what may change when it is sent back is
  `amendableOf` (a lost tool's quantity is checked by
  `ToolLoanService.checkLostAmendment`). Approving writes `APPROVED` then
  `COMPLETED` with the posted movement; read history ordered by `at`, then
  `seq`, as steps of one transaction share a time.
- **A slip posts first; the person collecting confirms it beside the ledger.**
  An issue or tool loan slip (one `issueId`) is confirmed in
  `receipt_confirmations` by counter PIN, signature or a photo of the signed
  slip, or the reason it wasn't is kept; it never moves stock (ADR-034). A
  worker or contractor confirms only their own slip; a machine or site's is
  confirmed by whoever collected, and someone who has left only by a paper
  slip signed at the time. A slip with every line reversed can't be confirmed.
  Return recipients through `publicRecipient`
  (`src/modules/operations/recipient-pin.ts`), never the raw row, so
  `pin_hash` never leaves the server, and check a PIN with `verifyPin`, outside
  the confirmation's transaction, so a wrong try is counted. On the frontend,
  open `HandoverPanel` after a slip posts; it keys the retry by a payload
  without the PIN or image, so neither is kept in the browser.
- **A recipient is read as the reader may see it (F20).** `GET /recipients`
  answers through `forViewer` (`recipient.service.ts`): tools out and overdue
  for everyone, unit by unit (`toolsOutByRecipient`, counted as Tools counts
  them; never add metres to tools counted each),
  `pinSet`/`pinLocked` only for whoever issues, lends or keeps Recipients, the
  wrong tries and unlocks only for `manage:recipients`. Deactivating someone
  with tools out, or making a person with a PIN, trade or account a machine
  or site, is a 409 until confirmed (`confirmToolsOut`, `confirmDropPerson`);
  the deactivation holds the row `FOR UPDATE` and `checkRecipientActive`
  holds it `FOR SHARE`, so call that on any new path that lends or issues.
  An account is linked to a recipient only if `LINKABLE_ACCOUNT`
  (`identity.service.ts`) allows it: no Admin or Client role; the picker and
  `checkAccount` read the same rule. The one exception: when editing, the
  picker also lists the account already linked to that recipient, whatever
  its roles and even if inactive, so the form shows what is saved; it stays
  linked until changed, and a new link is checked again.
- **A supplier's page asks only for its own (F21).** `GET /purchase-orders?supplierId=`
  lists one supplier's orders of the kinds the reader sees, and `GET /suppliers/:id`
  adds `openOrders` (counts of each kind) for `edit:supplier`; totals on the page are
  per unit (`lib/supplierOrders.ts`). A draft isn't submitted while its supplier is
  inactive: `submit` holds the supplier row `FOR SHARE`, a supplier update `FOR UPDATE`.
  A supplier save that changes nothing writes nothing; address and notes keep their
  line breaks (`cleanLines`).
- **Project material leaves the store on the Workshop Manager's approval
  (ADR-043).** `InventoryService.issue` refuses a project unless
  `IssueRequestService.approve` passes `approvedRequestId`; the counter asks
  through `POST /issue-requests`, and only the Workshop Manager, or the
  Director standing in, approves (Admin only by holding one of those roles).
  The approval writes the slip's `APPROVAL` receipt confirmation, so a project
  slip asks no PIN. A project issue takes only stock held for it, and Stores
  stock never goes to a project (`checkIssueStock`); a Projects item's Stores
  stock is a leftover, moved to Stores before it is issued
  (`refuseProjectsItemFromStores`). In integration tests issue to a project
  with `issueToProject` and `workshopManager` (`integration/helpers.ts`).
- **A quality plan changes only as a draft (ADR-049).** A project's Quality
  Control Plan is drafted from `quality/qcp-template.ts`, edited while a
  draft by the Quality Engineer or the Workshop Manager (or anyone holding
  `manage:quality` or `contribute:quality`, Admin among them), and approved, or sent
  back with a note, only by someone holding the `WORKSHOP_MANAGER` or
  `DIRECTOR` role (`QUALITY_APPROVER_ROLES`, ADR-055; Admin approves only by
  holding one). An approved plan is never edited: change it with a revision
  (`QualityPlanService.revise`), which supersedes it when approved. Every
  change takes the project's row `FOR UPDATE` first; one DRAFT and one
  APPROVED plan per project are held by partial unique indexes. Saving a
  draft's steps keeps the records raised against them on the same steps. A
  project's own manager sees its plan without `view:quality`.
- **A plan is signed in the system, column by column (ADR-061).** Each step
  of the plan in force is cleared in `quality_plan_sign_offs`: A by the
  `WORKSHOP_MANAGER` role, B by `QUALITY_ENGINEER`, C by a `CLIENT` given the
  project, each only where the column has a check (`quality/quality-sign-offs.ts`:
  `partiesOf`, `progressOf`); taken back only by whoever gave it. A signer may
  add an optional remark of their own (ADR-066, `remark`, migration 98), shown
  and printed under the step's remarks as "A (PM): …"; the step's own remarks
  stay fixed at approval. Hold
  points aren't enforced by the plan alone: columns B and C wait only while a
  request for inspection of the step is open (ADR-063). The print (`quality/qcp-pdf.ts`) shows each signer's
  initials and, at the foot, names, "Signed off in system", the date and `users.phone`.
  A project is completed only with no plan still a draft and every clearance
  on the plan in force signed, or, for a plan signed by hand, its scan
  uploaded (ADR-085: `quality_plans.signing` SYSTEM or HAND, chosen by the
  Quality Engineer or the Workshop Manager, `HAND_SIGNING_ROLES`; it prints
  blank with `?blank=true`; the scan, in `quality_plan_hand_copies` (only added, migration 118), clears
  it at once in `completionBlocker` and `gapsOf`, and goes in the pack after
  the plan's page; the plan in the system stays and may still be signed). A step naming its verification document is
  signed only with a record of it on the step, B and C only after A, B not
  over an open NCR on it; the Quality Engineer or the Workshop Manager
  (`STEP_SEND_BACK_ROLES`, ADR-085) may send a step back to A (ADR-075): the rule is `signRefusal` in `quality/step-evidence.ts`, which the
  plan also returns per step as `waiting`, so a new path that signs, or that
  withdraws a record or removes a file, reads it there. Several steps are
  signed at once through `QualityPlanService.signMany`, all or none, by the
  same `signSteps` as one step (one read, one write); a hold point not released is neither refused nor warned of
  (ADR-081, amending ADR-076). In integration tests
  `signWholePlan` files the evidence it needs (`fileEvidence`). On a revision's approval the step's records
  follow it (`pairSteps`: same stage and description, in order). There is
  no migration 78; the workshop's permission is `contribute:quality`.
- **Quality records go through `QualityRecordService` (ADR-051).** Each kind
  (NCR, concession, technical query, COC, document, inspection report, request for inspection) has its own statuses,
  held by a CHECK; its form's fields are JSON checked by kind in the service.
  A concession is approved on screen row by row (ADR-062,
  `concession-approvals.ts`): Quality and Engineering by two different Quality
  Engineers, the requester (whoever raised it: only a Quality Engineer raises a
  concession, ADR-069), then released by the Workshop
  Manager; Quality, Engineering or the release may reject it with reasons. It
  takes no signed copy and isn't edited once anyone approves it. There is no
  Engineer role (no migration 79). An NCR closes only when the action is
  effective and the originator satisfied. An inspection report is measured and
  signed on screen (ADR-064, `inspection-readings.ts`, mirrored in the
  frontend's `lib/inspection.ts`): the Quality Engineer enters readings, each
  IN or OUT against its tolerance (else judged PASS or FAIL); submitting
  rejects a part with any row out and raises its NCR; an internal report is
  reviewed by a Quality Engineer and approved by the Workshop Manager, an
  external one is done on submission; it takes no signed copy and isn't
  edited once submitted unless sent back. A Request for Inspection (ADR-063) is raised by the
  Workshop Manager or a Quality Engineer (ADR-070, `requestedAs`, printed beside
  the name) with 48 hours' notice; the Quality Engineer prepares the
  inspection report from it (`inspection_request_id`), its parts the
  request's items, fixed; closing the report closes the request. A request ticking
  Pressure test also takes a pressure test (ADR-065, `cylinder-test.ts`,
  mirrored in `lib/cylinderTest.ts`): entered by the Quality Engineer, each item
  on the sheet of the test picked for it (ADR-067, `testType`: single acting,
  double acting or mechanical seal, only its sections kept), any pressure drop
  failing a cylinder and any leak a seal, raising its NCR; each submission is
  an attempt (ADR-072, `fields.attempts`, `attemptsOf`/`forRetest`/`cylinderPages`):
  a failed item is retested alone, a failure again added to its NCR. It is
  run from a handwritten sheet (ADR-084): Print gives the blank floor sheet
  while OPEN, the inked scan is uploaded as a signed copy (only while OPEN),
  SUBMIT needs one and ties it to the attempt (`sheetFiles`, then not
  removable), leakage and the pressure drop take N/A, and there is no Retracted
  column; once every item has passed, `ISSUE` (Quality Engineer, or Workshop
  Manager standing in) writes `fields.certificate` (`AFRI-PTC-<job>-NNN`,
  `certificateNumber`) and closes it. The certificate (ADR-087) is one for the
  whole test (continued over a page only when its items fill one), each item with its test pressure and no readings, signed by hand
  (Workshop Manager for release, Quality Engineer to certify); its scan is
  uploaded as a signed copy of the closed test (`certificateScans`: a signed
  copy that is no attempt's sheet), and in the pack the latest scan goes in,
  then the sheets; without one the test is a gap. A test closed before ADR-084 by an uploaded release keeps that; a
  request closes once every report it asks for (`reportsAskedFor`) is closed. Requests stay
  out of the data pack (`NOT_IN_PACK`). A project is completed only with no NCR open. Files are PDF, JPEG or PNG up to
  10 MB, typed from their first bytes, uploaded as `application/octet-stream`
  (the RFQ module owns the `application/pdf` parser). A record's step, and a
  pack's plan and index, belong to its own project, held by constraint
  triggers (migration 87; a report's request, migration 94). Rollbacks run newest first: 118, 117, 116, 115, 114, 113, 112, 111, 109, 108, 106, 105, 104, 103, 102, 101, 99, 98, 97, 95, 94, 92, then Project Control's 90 and 89, 87, 86, 85, 84,
  82, 81, 80, 77; 110, 107, 100, 96, 93, 91, 88 and 83 have none (enum values). 80's rollback drops the
  `QualityRecordKind` and `QualityDocumentSection` types, so after 80 is put back run 83, 93, 96 and 110 again for their later values, then 115, 116, 117 and 118.
  A document's section is a row of `quality_document_sections` (ADR-080,
  migration 115), one list for every project: added while filing, kept by
  the Quality Engineer (`DocumentSectionService`), retired and never
  deleted; a new path choosing a section calls `DocumentSectionService.check`.
  Once a project has an index, a document is filed under one of its items
  and takes the item's section (`documentSection`); in integration tests
  file one with `filedIn` (`integration/helpers.ts`).
- **The data pack is generated, never uploaded (ADR-052).** `DataPackService`
  builds each version from the plan in force and the records (`data-pack-pdf.ts`:
  pdfkit for the pages the system draws, `pdf-lib` to merge filed PDFs and
  images). Its gaps and approval rules live in `data-pack.service.ts`; the
  plan's page is the plan as printed with its clearances, and clearances
  still to sign are a gap (ADR-061).
- **The data pack holds what its index lists (ADR-053).** A project's index is
  copied from the built-in default (migration 82, not edited in the app,
  ADR-057), edited, and signed off in the system by a Quality Engineer alone,
  as Afrinov Quality, which signs it (ADR-071, ADR-077), with a SHA-256 of the
  items (`data_pack_index_sign_offs`); the Workshop doesn't sign it, send it
  back or wait on it, and its sign-offs from before are kept but not printed
  (migration 113 signed the drafts Quality had signed off). Uploading a
  stamped scan still signs it for a client who asks. A change after signing is
  a revision. Records go under an
  item by `index_item_key`, else by the item whose default section or kind
  matches (`itemOf` in `data-pack-index.service.ts`); a pack is approved only
  from the signed index. The index is signed (in the system or on paper) only
  once every applicable item has a record filed (`unfilledItems`), and a pack
  is generated only once `gapsOf` is empty, then reviewed and approved by the
  Quality Engineer (ADR-083): in integration tests file under, or mark not
  applicable, every item before signing, and sign the whole plan first.
- **A client's person sees only their plans (ADR-061).** Someone whose only
  role is `CLIENT` holds no permissions and is given projects by an Admin
  (`client_project_access`, `clientProjects` on `/users`). The authentication
  hook refuses them every route not in `src/shared/client-fence.ts`, because
  many routes answer any signed-in person: a new route a client must reach goes
  on that list, with its project checked. `CLIENT` is never combined with
  another role. In the app, `isClientOnly` shows them Quality Control alone.
  The Quality Engineer or the Workshop Manager also invites one from the plan
  in force (ADR-086, `quality/client-invite.service.ts`, migration 117): an
  address and steps with a column-C check; the link (`/client-invite#token`,
  only its SHA-256 kept) is given once and emailed by the sender, as the
  platform sends no mail. `POST /client-invites/preview` and `/accept` are
  public, accept on the sign-in rate limit (`STRICT_AUTH_PATHS`); accepting
  makes a client-only account or checks an existing one's password through
  `AuthService.login`. A person who came by invite signs only the steps of
  their invites on the plan in force (`invitedStepsOf`, read by any path
  that signs column C); one given the project by an Admin, every step.
- **A form printed for signing comes back as its signed copy (ADR-054).** A
  COC prints from `quality/forms-pdf.ts`, as do the concession (QAS-003), the
  request for inspection (QAS-008) and the Dimensional Inspection Report, which are signed on screen
  (the logo is `afrinov-logo.ts`); the scan is a record file with
  `signed_copy`, and in the pack the latest one goes in alone, never the
  unsigned page; without it a COC stays out of the pack and is a gap
  (`SIGNED_FORMS`, `notSignedYet`, ADR-079; a pressure test left it in ADR-084
  and is a gap until its certificate is issued). A report signed on paper
  before ADR-064 still closes from its scan with a disposition per part (ADR-059).
- **Project Control measures a job against what Sales sold it for (ADR-060).**
  A project's budget is an approved Sales RFQ accepted once the client orders
  (`ProjectBudgetService.accept`): frozen at cost, one current per project
  (partial unique index), replaced only with a reason; a current budget's
  quotation isn't cancelled. A step's crew is store recipients with a trade
  (`recipients.labour_rate_id`), set through `ProjectScheduleService.setCrew`.
  A working day (`timesheets`) is recorded by `record:time`, only for a day before
  job cards start (and then only one's own: `needOwnDay`), and approved only
  through `checkDecider`: the Workshop Manager or the Director, never anyone
  who recorded, changed or submitted it, nor the person themselves. Only
  APPROVED time counts as booked; RETURNED counts nowhere. Every figure is
  defined once, in `control.service.ts` (the budget's own in
  `budget.service.ts`); overtime only in `time-rules.ts`,
  which reads its rules from the `projects.*` settings, judges each minute in
  South African time and never rounds time. A new path that books time to a
  step holds the project's row `FOR SHARE` (as `checkDay` does), so a project
  isn't closed under it; a step with time isn't removed. Rand goes only to
  `view:project_budget` or the project's own manager, cut on the server
  (`controlViewer`). In integration tests, see
  `integration/project-control.real-http.test.ts`.
- **A job card comes from the plan (ADR-073).** On from `projects.jobCardsFrom`
  (blank is off), `tickJobCards` (`project-control/job-card.job.ts`, every five
  minutes) issues each worker's card, and closes one not sent by
  `projects.jobCardCutOff` (24:00) on the next working day. Only its own person fills it in and sends
  it. A line needs a reason only over plan (`lineProblem`), and a day that runs late needs
  its own `late_reason`; a deadline is always `cutOff(day, closed, cutOffAt)` with
  `planSettings` (`projects.jobCardCutOff`), counted from today when a card goes out or is sent back late. A clock-out before the clock-in is never taken as the next morning's: it needs `night` from HR. No hours are approved without HR's clock times: a card waits by `clockHoldUp`, a day recorded without one by `dayHoldUp`, and HR's times can't change while either is approved (a day approved before the rule can still be given them once). Only the project's manager or Admin gives out work (ADR-074): never add a path by which
  someone gives themselves any. Weekend work is `day_off_work` (`setDayOffWork`, `giveOutDayOffWork`),
  under the `afrinov:job-cards` lock, taken before any row. Work planned that
  day joins today's card until it is sent or closed (`addNewWork`, never inside a plan's transaction). Pay is the clocked
  hours less lunch (`projects.lunchFrom`, `projects.lunchMinutes`, in the time rules), with none before a weekday's start unless approved work began then
  (`paidSplit`); a job's cost is the booked ones. A card's unallocated time is worked out only in `cardTotals`
  (`job-card.rules.ts`), never on the frontend (a day without a card: `timesheet-report.ts`), and has no other name. Hours left give the percentage,
  never typed, and a crewed step's progress comes only from approved cards.
  Approving posts the working day (`postJobCardDay`), changed after that
  only by reopening the card. A path that changes a step's dates, links, crew
  or progress ends with `settlePlan` (`schedule-plan.service.ts`), under the
  schedule's row lock. `overlapping` sees only ledger writes: race cards with
  `Promise.all`.
- **The server decides whose work a person sees (ADR-074).** `workloadScope`
  (`project-control/workload-scope.ts`) is the one answer: everyone's with
  `view:workload` or managing an open project, else their own, never the person a
  request names. A route that returns a crew's names or hours cuts them by
  `crewScope` and gives the rest `crewCount` and the total; `ProjectScheduleService`
  asks for a reader, so `EVERYONE` is passed only where the caller cuts the answer
  itself. Clock times and overtime also need `view:time`. `SUPERVISOR` only reads.
- **One rule gives a day's work (ADR-074).** `dayWork` (`job-card.rules.ts`) decides
  what the plan gives each person on a day, for the morning's cards (`workFor`) and
  for days to come (`planAhead`, which only reads). Never ask `workFor` for a later
  day: it gives the same hours again. A change to either is held by
  `integration/week-ahead.real-http.test.ts`: Monday's view is what each morning gives.
- **A range adds up its days (ADR-074).** Who is busy and Timesheets read the same small
  row for each person and day (`cardDays`, `otherDays` in `project-control/day-figures.ts`),
  then `cardTotals` and `paidSplit` work out the hours: never write a lunch, overtime or
  kept-rule in that SQL, and count or total from the small rows, not a page of full ones.
  `projects.weekDays` hides columns only. Held by `integration/date-ranges.real-http.test.ts`.
- **The requirements live in one catalogue (QA-07).** What the system does,
  rule by rule, is `docs/quality-assurance/requirements/catalogue.mjs`. A
  change that adds or alters a behaviour adds or amends its requirement
  there; then run `npm run docs:requirements` and `npm run docs:stamp` (from
  `afrinov-platform/`) and commit the catalogue page and matrix they write.
  `docs-ci.yml` fails while the page and the data differ. Where the trace
  finds no test, name the test in the requirement's `tests`, never leave it
  untraced. Rebuild the matrix at each release.
- **A setting on the page has an effect.** Add a key to `SETTING_CATALOG` only
  with the code that reads it; one nothing reads is retired with a migration
  that deletes its row (ADR-035). A changed description needs a migration too:
  Settings shows the row's description and the seed never rewrites a row.
- **A sign-in ends after the idle time, and after 12 hours.** Tokens last
  `security.sessionTimeoutMinutes` and carry `auth_time`; issue them only
  through `issueSessionToken` (`src/modules/identity/session.ts`), never
  `app.jwt.sign` in a route. The `authenticate` hook refuses a token older than
  the idle time in force now. On the frontend `SessionKeeper` renews through
  `POST /auth/refresh` only after the person's own input (pointer, key, wheel,
  touch), never because a request was made, so a page that polls still signs
  out when left alone (ADR-035). Signing out ends the sign-in on the server:
  `POST /auth/logout` sets `users.signed_out_before` and the hook refuses an
  older sign-in, as for a password change (ADR-042).
- **A password change ends every other sign-in; someone always holds Admin.**
  A sign-in that began before `users.password_changed_at` is refused, and while
  `must_change_password` is set (an Admin's temporary password) only
  `/auth/me`, `/auth/refresh`, `/auth/password` and `/auth/logout` answer. Any path that sets a
  password sets `passwordChangedAt` too. No answer carries a raw user row, so
  `passwordHash` never leaves the server (AUD-006, TD-028): the user-management
  answers (`/users`) select `USER_FIELDS`, sign-in, renewal and password change
  return `toSessionUser` (built field by field from `SESSION_USER_INCLUDE`), and
  `/auth/me` answers from the token's claims (all in `src/modules/identity/`).
  `UserService.update` refuses a change that leaves no active Admin, or that
  brings two or more down to one
  (`MIN_ADMINS`, kept in step with `src/lib/admins.ts`), under the
  `afrinov:admins` lock (ADR-036).
- **Controls (ADR-039).** Only `edit:unit_cost` (Admin, Procurement) sets an
  item's unit cost, a change needs `unitCostReason`, and each is a row of
  `material_cost_changes`. A write-off is judged with the same person's
  write-offs of the item over 7 days (`recentWriteOffQuantity`): pass it to
  `writeOffRule` on any new path that writes stock off. Changing an approved
  order's `SIGNED_TERMS` sends it back for signing. Closing a project, or
  changing its manager, takes `close:project` or being its manager
  (`CloseRights`, required: never default it to true). Switching off either
  `TWO_PERSON_SETTINGS` needs a reason; "Reset to defaults" resets one
  section. Sign-ins go on `sign_in_events` (`recordSignIn`), kept 12 months.
  `POST /purchase-orders/:id/receive` and `POST /stock-items` are retired: in
  integration tests receive with `receiveOutstanding` (`integration/helpers.ts`).
- **A signer who wants an order changed sends it back (ADR-095).**
  `PurchaseOrderService.sendBack` returns a waiting order to DRAFT with a
  reason; who may is `sendBackRefusal` (`po-approval.ts`), which reads
  `signRefusal`, so a change to who signs changes both. A draft with a
  revision above 0 was approved before: don't treat it as gone to nobody.
  An order's `canCancel` is the whole answer: a status in
  `CANCELLABLE_STATUSES` and no `cancelRefusal`, which is only the setting's part.
- **Whoever changed an order doesn't sign it (ADR-096).** `update` adds the
  editor to `changedByIds` when it changes the money or `SIGNED_TERMS`, and the
  last signature empties it. A new path that changes either adds them too, and a
  new signed term goes in `SIGNED_TERMS`.
- **An order's lines are sorted by `lineNo`.** It is the No. on the printed order.
  A read that returns an order's lines takes `LINES_IN_ORDER`
  (`procurement.service.ts`) or the same `orderBy`: with none, PostgreSQL moves a
  line once it is changed. A new path that writes lines numbers them from 1.
- **An order has one delivery date (ADR-099).** It is the order's
  `expectedDeliveryDate`, which every line shows; a new path that raises or
  edits an order takes it from `orderDateAfter`
  (`modules/procurement/order-date.ts`) and writes no date on a line. Reading a
  line's date stays `line.deliveryDate ?? order.expectedDeliveryDate`: orders
  from before the rule keep theirs until next edited.
- **An RFQ's award asks why unless it is the clear choice (ADR-097).**
  `awardConcerns` is written twice, in `rfq.service.ts` and the frontend's
  `lib/rfq.ts`, with the same words: change both. Quotes in different currencies
  are compared in rand before VAT, never by net value. An RFQ whose order was
  cancelled stays AWARDED but takes quotes and an award again: ask
  `orderFellThrough`, not the status alone.
- **A quote is worth its price after discount (ADR-098).** Value a quote's lines
  through `quotedLines` (`po-pricing.ts`), never `unitPrice` alone; an award
  keeps the list price and discount apart. Only the savings report
  compares before discount, quotes and orders alike.
- **Putting stock right (ADR-040).** Goods going back to a supplier are a
  `RETURN_TO_SUPPLIER` against a receipt line, never a loss; a receipt line
  against an order is reversed with its order. Both lower the order line's
  received quantity through `lowerReceived` (`src/shared/inventory/receipt-corrections.ts`),
  after holding the order and its line (`lockOrderLine`) and before the stock,
  as receiving does. A posted receipt line keeps its movement in
  `transaction_id`. A tool checked in damaged is held for repair
  (`tool_repairs`): a new path that lends or moves a tool reads `heldAt`, and a
  transfer moves the hold (`moveHeld`). Counts are of one stock (Stores or a
  project's), FULL or SPOT, from a sheet with an `openedAt`; a moved line is
  held back, not the whole count.
- **Days are South African (ADR-041).** A day or month a person picks, or a
  report's default period, is UTC+2 all year: use `saDayStart`, `saDayOf`,
  `saToday`, `saMonth` and `saMonthRange` (`src/shared/dates.ts`), never
  `toISOString().slice(0, 10)` of a time or `T00:00:00Z`; on the frontend,
  `today()` and `saDay()` (`src/lib/dates.ts`).
- **A closed month keeps its figures (ADR-041).** An Admin closes a month
  that is over (`MonthCloseService`): its stock report is kept with every
  unit cost then, and the month's report and stock used in it read those.
  Reopening needs a reason. A new report that values a past period at unit
  cost reads `MonthCloseService.pricesFor` for closed months.
- **Every document carries the Afrinov header; the tool writes it.** Logo,
  document ID, title over type, last updated and by whom, between
  `afrinov:document-control` comments at the top of each controlled Markdown
  file. After adding, changing, moving or removing a document, run
  `npm run docs:stamp` (from `afrinov-platform/`) and commit what it writes;
  `docs-ci.yml` fails otherwise. Never edit the header by hand, and never
  reuse an ID. Scope, IDs (interim `AFRI-OMS-…`) and people are in
  `docs/document-control/register.json`; the standard is
  `docs/document-control/STYLE_GUIDE.md`. This file is outside the scope.
- **The seed loads demo data only with `SEED_DEMO_DATA=true`, never in
  production** (`src/db/seed-plan.ts`). Reference data (permissions, roles,
  settings, the admin) goes before the `if (!plan.demo)` return in
  `seed.ts`; anything a demo needs goes after it. `db:test:seed` and CI ask for
  demo data.
- **Backups are a service, not a habit** (ADR-037). `apps/backend/backup`
  (POSIX shell, LF endings via `.gitattributes`) backs up, encrypts, copies off
  site and records each run in `backup_runs`, which the app only reads
  (`GET /backups/status`). A new table is in every backup automatically; if a
  migration changes the table count a lot, check `BACKUP_MIN_TABLES`. CI runs a
  backup and restore test after the integration tests. The key and the
  off-site access live in `apps/backend/secrets/`, which `.dockerignore` keeps
  out of every image; the backend `checks` job builds the image and fails if
  they get into any layer, and a change to `.dockerignore` runs it.
- **The API emails its own alerts; releases go through `ops/` (ADR-088).**
  `modules/alerts` checks every five minutes what the API can see and emails
  the `ALERT_TO` addresses (both Admins) through Microsoft Graph (never SMTP with a password), or logs the
  alert without the `ALERT_*` settings; a new condition is a rule in
  `alert-rules.ts` with its test, and its detail says what to do. A version
  is installed with `ops/deploy.sh` and undone with `ops/rollback.sh`;
  `ops/restore.sh` puts a backup in place. They are bash, run on the server
  from `apps/backend`, and checked by ShellCheck in CI: keep each script's
  body inside `main()`, because the checkout replaces the file as it runs.
  Recovery objectives: RPO 24 hours, RTO one working day.
- **Production runs both Compose files.** `apps/backend/docker-compose.prod.yml`
  binds the database and API to `127.0.0.1` only; the server's
  `apps/backend/.env` sets `COMPOSE_FILE` to include it. The step-by-step guide
  is `afrinov-docs/docs/12-operations/deployment.md`: keep it in step with any
  change to the stack, its settings or the go-live steps.
- **Behind a proxy, `TRUST_PROXY` names it** (addresses only; `true` and hop
  counts are refused), or every person counts as the proxy's address for the
  sign-in limit (`afrinov-docs/docs/12-operations/reverse-proxy.md`).
- **An interactive transaction has 15 seconds unless it says otherwise (QA-09).**
  The client's default for `$transaction(async (tx) => …)` is `TRANSACTION_TIMEOUT_MS` (`src/shared/db.ts`), not
  Prisma's 5 s, because a stock write waits for its balance lock inside its
  transaction. Pass a `timeout` only for longer work (a job, the
  reconciliation, an import), never a shorter one, and keep any transaction a
  request runs below the 30 s request timeout. `integration/transaction-waits.real-http.test.ts`
  holds it.
- `pino-pretty` is loaded by name as a Fastify transport target
  (`src/server.ts`), so it looks unused to static analysers but is required.
- **Icons come from two SVGs.** `public/favicon.svg` is the tab icon (16 and
  32 px, no veins) and `src/assets/icon/afrinov-mark.svg` the full mark; after
  editing either, run `npm run icons --workspace=@afrinov/frontend` and commit
  the PNGs and `favicon.ico` it writes. `src/icons.test.ts` checks the links,
  sizes and that both SVGs parse (an XML comment can't hold a double hyphen).
- Tailwind CSS 4 is configured in CSS (`src/index.css`), not a JS config. See
  the comment above the `@theme inline` block before editing colour tokens.
