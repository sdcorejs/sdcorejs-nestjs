# sdcorejs-nestjs - Agent Instructions

Neutral NestJS framework library. Base classes + cross-cutting concerns (multi-tenancy, audit, permission, request context, cache, HTTP client, JWT, Zod validation) with **every domain specific injected via DI strategies**. Extracted from `be-masterdata/core-be/` and refactored to be reusable across any NestJS 11 + TypeORM 0.3.x project.

The current version and public import paths come from [package.json](package.json). For the 1.4 line read [migration notes](docs/migration-1.4.md). Preserve existing consumer behavior unless an application selects the new options.

## Architecture

Publish a neutral NestJS library. The host owns bootstrap, authentication, migrations and domain policy. `SdCoreModule.forRoot` wires context, tenancy, audit, permission, HTTP and cache. JWT, i18n, queue, uploaded files, action history and scheduler require explicit configuration.

| Import below `@sdcorejs/nestjs` | Public surface |
| --- | --- |
| Root | `SdCoreModule`, common providers and tokens |
| `/core` | TypeORM, transaction, tenancy, audit, request context |
| `/auth` | JWT, Keycloak, internal and verified-session guards, permissions |
| `/services` | HTTP client and cache |
| `/validation` | Zod v4 guards, parsing, presets |
| `/queue` | BullMQ producers and workers |
| `/features` | Uploads, publication, history and scheduler |
| `/i18n` | Resolvers, filters and EN/VI catalogs |
| `/utils` | SingleFlightService |

Keep package exports, tsup entries, TypeScript paths, example builds and EN/VI API coverage in sync. Import through the public barrels. TypeORM, the Express adapter and BullMQ use peer archives verified by `npm run check:backports`. Preserve a single installation for DI. Never bypass peer or release evidence checks.

## Core principles

- **Neutral ORM.** Keep domain column names out of generic helpers. Consumers pick columns via `@Scoped()` on the column (the property name is the column) and supply their own `ITenancyStrategy`/`IAuditStrategy`/`IPermissionStrategy`. Never reintroduce `tenantCode`/`departmentCode`.
- **No prototype pollution.** No `String.isUuid()` / `Array.prototype.distinct()` / `Object.propertyOf()`. Import from `@sdcorejs/utils` directly — `ValidationUtilities.isUuid` / `ArrayUtilities.distinct` from `@sdcorejs/utils/fns`; for type-safe field names use the `NestedKeyOf<T>` type from `@sdcorejs/utils/models`. The library does **not** re-export these — the `src/utils/` barrel only exports package-owned NestJS utilities such as `SingleFlightService`.
- **TypeORM 0.3.x bound.** No ORM abstraction layer — lean into TypeORM directly.
- **Strategies are DI tokens, not subclassing.** Use the strategy interface and injection token for each concern. Missing required scope or identity must fail closed.
- **Bilingual errors.** Throw with i18n **codes**, not literal sentences. The consumer's i18n layer maps `code` + `data`. Validation issues carry the Zod message (set it to an i18n code in your schema) — see [src/validation/zod.utils.ts](src/validation/zod.utils.ts).
- **TDD, high coverage.** Every behavior ships with a `*.spec.ts` next to it. Release is blocked under the coverage threshold.
- **Dual ESM + CJS.** `tsup` emits both (`.mjs`/`.cjs`); `tsc` emits `.d.ts`. The `exports` map wires all three per sub-path.

## Consumption and verification

- Use `@Scoped` with an explicit strategy. Raw SQL must carry its own scope predicates. For integer IDs an additional primary key must have a required scalar scope. The migrated history table stores text resource IDs. Keep `logHistory: 'required'` transactional and test all mutation types. Use `can` plus a verb for server-computed actions, `is` for state and `expiresAt` for deadlines. Keep legacy database names mapped and document upgrades.
- Pass the same active runner to reads and writes. Let failures reach the owner. Preserve the legacy filter policy and hard delete by default. Exercise strict and versioned paths in PostgreSQL.
- Run a host session guard before `VerifiedPermissionGuard`. Only an authenticated principal can set identity. The application owns resource access decisions.
- Zod v4 is a runtime dependency. Redis, AWS and JWT packages are optional dependencies. Keep lazy loading and missing-provider tests. Do not add `ioredis` to devDependencies.
- Run `npm ci`, `npm ci --prefix site`, `npm run typecheck`, `npm run examples:typecheck`, `npm run lint`, `npm run format:check`, `npm test`, `npm run test:coverage` and `npm run build`. Run `npm run docs:check` for public changes.
- Verify packed ESM/CJS consumers, DI and exports using the workflow in `.github/workflows/ci.yml`. Supply a disposable local PostgreSQL database named `core_test` for `npm run test:postgres`. Check fresh and upgrade consumers and the release audit before publication. Report checks actually run.

## Gotchas

- **Express 5 read-only `req.query`/`req.params`.** `ZodValidationGuard` mutates query/params **in place** (delete keys + `Object.assign`) instead of reassigning, because Express 5 makes them getter-only. `req.body` is freely reassignable. See [src/validation/zod-validation.guard.ts](src/validation/zod-validation.guard.ts).
- **Guard order.** Place `ZodValidationGuard` AFTER `AuthGuard`: `@UseGuards(AuthGuard, ZodValidationGuard(schema))` — unauthenticated requests must not reach validation.
- **`apiError` envelope.** Errors use `apiError(code, message, data?)` from `src/core/orm/types/api-response.types.ts`. Validation failures throw `BadRequestException(apiError('core.validation.failed', 'Validation failed', { issues }))`.

## Reference docs

- [README.md](README.md) — public-facing overview + install.
- [docs/migration-from-core-be.md](docs/migration-from-core-be.md) — mapping from the original `be-masterdata/core-be`.
- `.sdcorejs/specs/nestjs/` + `.sdcorejs/plans/nestjs/` — design contract + implementation plan for the extraction.


## Instruction provenance

Unique guidance from [CLAUDE.md](CLAUDE.md) is consolidated here. Existing AGENTS scope, approval rules and confirmed conventions remain authoritative. CLAUDE.md is retained; update shared conventions together rather than maintaining independent conflicting rules.

## Attachment publication invariants

Shared file publication belongs to one neutral capability under the existing features entrypoint. Consumers inject trusted policy, transaction/CAS repository and byte/object ports; never copy domain publication engines or export raw internal storage drivers. A client flag or URL never authorizes public access. Stage a valid domain assignment and immutable publication intent in one transaction; keep the original private and use a separate immutable rendition. Only acknowledge a URL after exact object integrity and a still-current fenced binding commit. Private replacement must retire all older logical-binding generations; unlink immediately hides the URL. Preserve unknown outcomes and retirement tombstones for late writes. Use an explicit HTTPS CDN base and external delivery profile; configuration/HEAD does not prove live public access or cache recall. Run the common conformance suite for every consumer adapter and label local synthetic versus real storage/DB/CDN evidence. See docs/uploaded-file-publication.md.
