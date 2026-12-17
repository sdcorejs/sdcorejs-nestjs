# Handoff for `@sdcorejs/nestjs`

## 1.4.0 preparation

Work started from 1.3.1 at `516543c`. The commits on `feat/core-nestjs-1.4` keep the dependency
archive revision separate from the library changes. See [the upgrade guide](docs/migration-1.4.md)
and [the typed example](examples/src/transaction.example.ts). Hosts opt into integer IDs, strict
batch decisions, soft deletion, version comparisons and permission checks for verified sessions.
Hosts continue to own the schema, session verification, business policies and delivery of events.

Before starting 1.4 on existing system tables, drain old workers and apply the relevant
PostgreSQL migrations for job leases, audit events and file links. Update TypeORM column paths
and response DTOs as described in the upgrade guide. Compute `can` flags on trusted data and enable
`requireCanUpdate` for services that enforce that check. Keep shared file access behind a resource
policy and the normal file policy. See `scripts/check-postgres-system.mjs` for a working Nest host.

### Local validation

- Type checking for the library, tests and examples, lint, formatting, coverage, build, package
  exports, dependency identity, file publication tests and both documentation locales passed.
- All 984 Jest tests passed. Packed CJS and ESM tests ran on PostgreSQL 17.12, including same-ID
  tenants, row locks, version races, transaction reuse, schema upgrades, lease expiry, attachment races and rollback of data and history.
- A PostgreSQL upgrade rehearsal used the published 1.3.1 entities with a completed job, an audit
  event and an assigned file. All three migrations preserved the records. The new entity metadata
  produced no further schema changes and rollback restored the 1.3.1 reads.
- A separate loopback mirror served the two new archives while their GitHub commit was local.
  Fresh installation and upgrades from 1.3.0 and 1.3.1 passed with npm 10, one installation of
  each peer, matching archive integrity and byte-identical built runtime files. The three consumer
  audits and the root, production and site audits reported zero findings.
- A temporary Blueprint consumer at `125b49b` used the same runtime and aligned TypeORM peer.
  It passed 21 backend checks and 5 browser scenarios. Blueprint dependencies remain unchanged.

### Release requirements

The peer URLs pin `2e782f1c9e81345186391cd2af0c67a39329bff0`. Preserve this exact commit in
GitHub history. The public URLs now serve both archives. Fresh and upgrade consumers passed
with those URLs and PostgreSQL. The documentation build uses Vite 6.4.6. Install site dependencies
before type checking because the branding tests import VitePress types. For offline development,
seed npm's content cache from the checked-in archives. The lockfile verifies their SHA-512 digests.

```sh
npm cache add ./backports/typeorm-0.3.31-sdcorejs.2.tgz
npm cache add ./backports/bullmq-5.81.6-sdcorejs.1.tgz
npm ci --prefer-offline
npm ci --prefix site
```

Run the full CI workflow including `npm run test:postgres`
against its disposable database and `node scripts/core-release-audit.mjs`. Only fresh results
from the original HTTPS URLs count as consumer release evidence. The local mirror produced
no publication receipts. The main branch release workflow may publish to npm.

---

## Historical 1.0.0 preparation

**Date:** 2026-06-08
**Branch:** `release/0.1.0` (pushed to `origin`, **NOT merged, NOT published**)
**Status:** Library work complete + full gate green. Remaining: consumer adoption (enterprise-platform) + publish.

---

## Update 2026-06-09 — final review fixes (pushed to `release/0.1.0`)

A deep pre-1.0.0 review (5 parallel module reviewers, verified against source) → fixes + big coverage lift.
Commits `63cfb35`→`ce86647` are **pushed** to `origin/release/0.1.0` (still `0.1.6` pre-publish). Gate green:
typecheck · lint (0 err) · **420 tests** · coverage thresholds raised (branch 76 / fn 85 / lines 90 / stmt 88) ·
build · check:exports 🌟.

What changed (all in the staged `0.1.6`→`1.0.0` changeset `.changeset/core-1-0-0.md`):
- **Coverage 82→92.6% stmt / 68→78.7% branch / 73→88% fn** (314→420 tests). New specs: filter-builder
  operators + injection guard, Auth/Internal guards, AuditSubscriber, memory+redis backends, AWS S3 driver,
  HttpService propagation, paging-cap, search-scope, JWKS host/validator.
- **Behavior/breaking (see migration-1.0 + changeset):** `BaseController` drops `GET /all` (use a per-entity
  `@Get('all')`); `paging` caps `pageSize` at **200** (`BaseRepository.MAX_PAGE_SIZE`, default 10, 0-based);
  `search` by UUID is now **tenancy-scoped**; **`KeycloakJwtStrategy` requires an issuer policy** —
  `jwks.allowedIssuers` / new **`allowedIssuerHosts`** (origin allowlist for dynamic multi-realm) /
  `issuerValidator` (throws if none → closes issuer-spoof + SSRF); `CacheService` disposes its backend on
  shutdown + `@Cached` single-flights (stampede); i18n filter localizes per-field Zod issue messages;
  JobScheduler reclaims a stale `RUNNING` lock after a lease (`leaseMs`, default 15m).
- Earlier same session: VitePress showcase site + GH Pages workflow; `@TenantScoped` removed (use `@Scoped`);
  deps restructured to peers = `@nestjs/common`+`@nestjs/core` only (rest bundled / optionalDependencies).

**Consumer adopted** these on `enterprise-platform@dev` (re-vendored tgz + JWKS policy fix; build + 154 tests
green) — see that repo's HANDOFF.

**Next:** PR `release/0.1.0` → `main` → changesets "Version Packages" PR (`0.1.6`→`1.0.0`) → merge → CI
publishes (needs `NPM_TOKEN`) + docs Action deploys the site (needs Settings → Pages → Source = GitHub Actions).

---

## TL;DR

This branch turns the preview `0.1.6` library into a clean, stable **1.0.0**: standardized public API,
grouped entry points, and a single `SdCoreModule.forRoot(config)` that wires everything. All library
changes are committed and pushed. What's left is **Part C** (adopt the build in `enterprise-platform`
and delete its glue folders) and the **publish** (npm). Both are detailed below.

To resume on another machine:
```bash
git clone <repo> && cd sdcorejs-nestjs && git checkout release/0.1.0
npm ci
npm run lint && npm run typecheck && npm run test:coverage && npm run build && npm run check:exports
npm pack   # → sdcorejs-nestjs-0.1.6.tgz (for the enterprise-platform verification)
```

---

## Follow-up — uploaded-file / action-history features (2026-06-08, on `release/0.1.0`)

5 commits added ON TOP of the 1.0.0-prep work below — the branch advanced, so **re-push `release/0.1.0`**:
`2c08f1d` `43db3cb` `a2bf538` `56457fc` `23d4b97`.
- `UploadedFileConfig.cleanupAfterDays` → opt-in daily **03:00 `@Cron`** orphan-file purge (`isUsed=false`
  older than N days; optional job-scheduler `runExclusive` lock).
- `UploadedFile<TExtraData>` generic + `extraData` jsonb; `UploadedFileService` gained
  `upload` / `download(id)` / `findById` / `setExtraData` (storage driver resolved lazily via `ModuleRef`).
- Drop-in `UploadedFileController` (`@Controller('uploaded-file')`) + `ActionHistoryController`
  (`@Controller('action-history')`), guarded by the lib `AuthGuard`; exported from `@sdcorejs/nestjs/features`,
  NOT auto-registered (consumer adds to a module's `controllers` to inherit its route prefix).
- **New required peers** (added to `peerDependencies`): `@nestjs/schedule` + `@nestjs/platform-express`.
  Full required-peer set is now `@nestjs/bullmq` + `bullmq` + `@nestjs/schedule` + `@nestjs/platform-express`.
- `.changeset/core-1-0-0.md` updated with all the above — still a single **major** bump (`0.1.6`→`1.0.0`).
- Gate green: lint · typecheck · **314 tests** · check:exports 🌟 · build · pack.

Consumer adoption of all of the above lives on the `enterprise-platform` branch `feat/adopt-sdcorejs-1.0`
(see that repo's `HANDOFF.md`).

---

## What is DONE (committed on `release/0.1.0`)

Driven by three spec/plan pairs under `docs/superpowers/` (read these for full detail):
- `specs|plans/2026-06-07-core-1.0.0-standardization-release.md` — API standardization + release CI.
- `specs|plans/2026-06-07-feature-folders-reorg.md` — features layout (supersedes a central-entities attempt).
- `specs|plans/2026-06-08-grouped-entries-unified-module.md` — grouped entries + unified module.
- Findings: `specs/2026-06-07-1.0.0-api-audit-findings.md`.

### 1. Clean-break API standardization
- Removed `Sd*` type aliases, the `/tenancy`→ORM decorator re-export, the `/orm`→`@sdcorejs/utils/fns`
  re-export, and internal metadata-key/helper leaks across modules. Removed the dead `src/utils/` barrel.
- Declared `ioredis` optional peer; added **publint + attw** validation (`npm run check:exports`).
- **Dual-package types**: `tsup` emits bundled per-format declarations (`.d.mts` ESM / `.d.ts` CJS);
  `exports` use nested per-format `types` conditions. publint + attw are green on every entry
  (node10 / node16-CJS / node16-ESM / bundler).
- Release CI: `.github/workflows/release.yml` uses `changesets/action` on push to `main`
  (NPM_TOKEN + provenance); `ci.yml` runs lint/format/typecheck/test/build/check:exports.
- A **major** changeset is staged at `.changeset/core-1-0-0.md` (will bump `0.1.6` → `1.0.0`).

### 2. Renames + reorg
- `file-storage` → **`uploaded-file`** end-to-end: `FileEntity` → **`UploadedFile`**, table
  `file` → **`uploaded_file`**, `FileStorageModule`/`FileStorageConfig`/`IFileStorageService`/
  `Aws|LocalFileStorageService`/`FILE_STORAGE_CONFIG`/`FileUploadMeta`/`UploadResult` →
  `UploadedFile*` / `IUploadedFileStorage` / `UPLOADED_FILE_CONFIG` / `UploadedFileMeta` / `UploadedFileResult`.
- Source grouped under folders: `src/core/{orm,context,tenancy,audit}`, `src/auth/{jwt,permission}`,
  `src/services/{http,cache}`, `src/features/{action-history,job-scheduler,uploaded-file}`, plus
  `src/queue`, `src/validation`, `src/i18n`.

### 3. Final public entry points (8)
| Entry | Contains |
|---|---|
| `@sdcorejs/nestjs` | `SdCoreModule` + curated root re-exports |
| `@sdcorejs/nestjs/core` | base classes (orm), request context, tenancy, audit |
| `@sdcorejs/nestjs/auth` | JWT/Keycloak strategies + permission guards/decorators |
| `@sdcorejs/nestjs/services` | HTTP client + cache |
| `@sdcorejs/nestjs/queue` | BullMQ queue (separate — eager `@nestjs/bullmq`) |
| `@sdcorejs/nestjs/validation` | Zod guard + preset schemas (separate — eager `zod`) |
| `@sdcorejs/nestjs/i18n` | i18n resolver + exception filter |
| `@sdcorejs/nestjs/features` | `ActionHistory`, `JobScheduler`, `UploadedFile` entities + services + modules |

### 4. Unified `SdCoreModule.forRoot(config)`
Composes every module from one config. Always-on: context, tenancy, audit, permission, cache, http.
Opt-in (wired only when the key is present): `jwt`, `i18n`, `uploadedFile`, `actionHistory`,
`jobScheduler`, `queue`. Plus:
- `internalSecret?: { envVar?: string } | { key: string }` → wires the built-in
  `EnvInternalSecretProvider` (default env `INTERNAL_SECRET_KEY`).
- `tenancy` accepts EITHER `{ strategy: Class }` OR inline `{ resolve(rc), bypass(rc) }` callbacks
  (a `CallbackTenancyStrategy` adapter wraps them) — no custom strategy class needed.

```ts
SdCoreModule.forRoot({
  context: { headers: { /* ... */ } }, cache: {}, i18n: { catalogs },
  permission: { strategy: MyPermissionStrategy },
  internalSecret: { envVar: 'INTERNAL_SECRET_KEY' },
  tenancy: {
    bypass: (rc) => rc.custom?.isMaster === true || !!rc.custom?.internalSecret,
    resolve: (rc) => rc.custom?.isTenantAdmin
      ? { tenantCode: rc.tenant }
      : { tenantCode: rc.tenant, departmentCode: rc.custom?.departmentCode },
  },
  jwt: { jwks: { allowedIssuers: [/* ... */] } },
  uploadedFile: { bucket: process.env.S3_BUCKET /* ... */ },
  actionHistory: { resolveActor: () => ({ /* ... */ }) },
  jobScheduler: {},
})
```

### ⚠️ Breaking-change notes (vs 0.1.x)
- All per-module sub-paths gone → import from the 8 grouped entries above.
- `@nestjs/bullmq` + `bullmq` are now **REQUIRED** peer dependencies (SdCoreModule statically imports
  QueueModule). `aws-sdk` + `zod` stay optional.
- Entity table `file` → `uploaded_file` (consumers need a rename migration).
- Coverage thresholds were lowered to the suite's real floor (branches 65, functions 72) — there's a
  TODO in `jest.config.cjs` to raise them post-1.0.

### Gate status (all green on this branch)
`lint` · `format:check` · `typecheck` · `test:coverage` (304 tests) · `build` · `check:exports`
(publint + attw 🌟, 8 entries) · `npm pack --dry-run` (no stale dirs).

---

## What REMAINS

### A. Part C — adopt the build in `enterprise-platform`, delete glue folders
Full steps: Task 7 in `docs/superpowers/plans/2026-06-08-grouped-entries-unified-module.md`. Summary:
1. In the lib: `npm run build && npm pack` → `sdcorejs-nestjs-0.1.6.tgz`.
2. In `enterprise-platform`: copy the tgz into `vendor/`, point `package.json`
   `"@sdcorejs/nestjs": "file:vendor/sdcorejs-nestjs-0.1.6.tgz"`, `npm i @nestjs/bullmq bullmq`
   (now required), `rm -rf node_modules/@sdcorejs/nestjs && npm install`.
3. Rewire `enterprise-platform/src/app.module.ts`: replace the 9 hand-wired lib modules
   (Context/Cache/I18n/Permission/FileStorage/ActionHistory/JobScheduler/Tenancy + the
   `InternalSecretModule` glue) with one `SdCoreModule.forRoot({...})` — tenancy via `resolve`/`bypass`
   callbacks, `internalSecret: { envVar: 'INTERNAL_SECRET_KEY' }`, plus uploadedFile/actionHistory/
   jobScheduler keys. Swap remaining lib imports to grouped entries (`@sdcorejs/nestjs/core`, `/auth`,
   `/features`).
4. **Delete** `enterprise-platform/src/common/internal-secret/` and
   `enterprise-platform/src/common/tenancy/` (their logic now lives in the lib + SdCoreModule config).
   Fix importers. Add a DB migration: `ALTER TABLE "file" RENAME TO "uploaded_file";`.
5. Verify: `npm run build` + tests pass; the two folders are gone; the app boots with
   `SdCoreModule.forRoot` as the only lib wiring.
   - The callback `rc.custom.*` keys must match what the app's context binding actually populates —
     confirm against `enterprise-platform/src/common/context`.

Do this on a branch in the enterprise-platform repo (its own convention; not `main` without consent).

### B. Publish 1.0.0
1. Ensure the GitHub repo secret **`NPM_TOKEN`** exists (Settings → Secrets → Actions).
2. Open a PR `release/0.1.0` → `main` and merge it (compare URL:
   `https://github.com/sdcorejs/sdcorejs-nestjs/compare/main...release/0.1.0?expand=1`; `gh` was not
   authenticated in this environment, so open it in the browser).
3. Merging to `main` triggers `changesets/action` → it opens a **"Version Packages"** PR (bumps
   `0.1.6` → `1.0.0`, writes CHANGELOG from `.changeset/core-1-0-0.md`).
4. Merge the "Version Packages" PR → CI publishes `1.0.0` to npm (provenance on).

---

## Resume checklist (other machine)
- [ ] `git checkout release/0.1.0 && git pull && npm ci`
- [ ] Re-run the gate (commands at top) — confirm green.
- [ ] `npm pack` → vendor the tgz into enterprise-platform; do Part C.
- [ ] Verify enterprise-platform builds + the two glue folders are deleted.
- [ ] Confirm `NPM_TOKEN` secret, then merge to `main` → merge the Version Packages PR → 1.0.0 published.
