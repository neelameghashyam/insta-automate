# Phase 2 — Project Scaffolding

**Exit criteria:** `npm install && npm run lint && npm run typecheck && npm test` pass at the root. `npm run dev` serves the SPA and `/api/health` from Wrangler locally. Migrations apply to PGlite and to a Neon dev branch.

## 2.1 Monorepo skeleton
```
/apps/web            React SPA
/apps/worker         Cloudflare Worker (API + cron + static assets)
/packages/shared     types, zod schemas, state machine, schedule maths, error classes
/docs                the 9 documentation files + research-notes.md
/plan                this plan
.env.example  .gitignore  .editorconfig  .nvmrc (22)  package.json (workspaces)
```
- Root scripts: `dev`, `build`, `lint`, `typecheck`, `test`, `format`, `db:generate`, `db:migrate`, `db:seed`, `deploy`.
- `.gitignore`: `node_modules`, `dist`, `.wrangler`, `.env*` except `.env.example`, `.dev.vars`.
- **Done when:** `npm install` works and the workspaces resolve each other.

## 2.2 TypeScript, ESLint, Prettier
- `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`), project references for each package.
- ESLint flat config with typescript-eslint, react-hooks, import order. Prettier.
- **Done when:** lint and typecheck pass on the empty projects.

## 2.3 Shared package
- `status.ts` (enums), `stateMachine.ts` (`canTransition`, `assertTransition`), `schedule.ts` (stubs), `schemas/*.ts` (Zod request and response schemas shared by the API and forms), `errors.ts`.
- **Done when:** it can be imported from both apps, and the state machine unit tests pass.

## 2.4 Worker scaffold
- `wrangler.jsonc`: `main`, `compatibility_date`, `compatibility_flags: ["nodejs_compat"]`, `assets: { directory: "../web/dist", not_found_handling: "single-page-application", run_worker_first: ["/api/*"] }`, `r2_buckets: [{binding: "REELS_BUCKET"}]`, `triggers: { crons: ["* * * * *"] }`, optional `kv_namespaces`.
- Hono app: `/api/health`, error middleware (safe JSON errors with a request ID), request logging.
- `env.ts`: Zod-validated `Env` bindings and secrets.
- `.dev.vars.example` for local secrets.
- **Done when:** `wrangler dev` answers `/api/health`, and `wrangler dev --test-scheduled` triggers `scheduled()`.

## 2.5 Database layer
- Drizzle schema matching 03-database-schema.md. `db/client.ts` exports `getHttpDb(env)` and `withTx(env, fn)` (WebSocket Pool, closed in `ctx.waitUntil`).
- drizzle-kit config. First migration `0000_init.sql`, with the partial unique indexes and CHECKs as hand-edited SQL if drizzle can't express them.
- `scripts/migrate.ts` and `scripts/seed.ts`.
- Test helper: `createTestDb()` using PGlite plus the migrations.
- **Done when:** migrations apply to PGlite in tests and to a Neon dev branch.

## 2.6 Frontend scaffold
- Vite + React + TS. Tailwind. `shadcn init` (Button, Card, Dialog, AlertDialog, DropdownMenu, Input, Textarea, Select, Tabs, Table, Badge, Progress, Tooltip, Toast/Sonner, Calendar/DatePicker, Sheet, Skeleton, Switch, Checkbox).
- React Router layout: sidebar (Dashboard, Library, Schedule, Calendar, Queue, History, Settings) and top bar (scheduler status pill, notifications bell).
- TanStack Query client, `api.ts` fetch wrapper (adds the CSRF header, maps errors to readable messages, redirects to /login on 401).
- Vite dev proxy `/api` → Wrangler dev port.
- **Done when:** the shell renders with placeholder pages, and `npm run build` outputs into `apps/web/dist`, which the Worker serves.

## 2.7 Test harness
- Vitest workspace config. Worker tests use `@cloudflare/vitest-pool-workers`. Web tests use jsdom + Testing Library + MSW.
- Mock modules: `InstagramClient` interface with a `FakeInstagram` test double (tests only), and an `R2` interface with an in-memory double.
- **Done when:** one sample test in each package runs from `npm test`.

## 2.8 Commit
- `chore: scaffold monorepo`.
