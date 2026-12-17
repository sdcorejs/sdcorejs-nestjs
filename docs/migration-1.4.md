# Upgrade from 1.3.1 to 1.4.x

## Install and check the dependency tree

Use Node.js 20, 22 or 24 and NestJS 11. npm installs three shared peers from immutable
GitHub archives. TypeORM 0.3.31 now selects glob 14.0.9. The NestJS 11.2.8 Express adapter
retains multer 2.5.0. BullMQ 5.81.6 moves from a bundled dependency to a shared peer and
selects semver 7.8.6. These repacks retain upstream runtime code. Verify the provenance
and SHA-512 records in [the manifest](https://github.com/sdcorejs/sdcorejs-nestjs/blob/main/backports/manifest.json).

```sh
npm install @sdcorejs/nestjs@1.4.1
npm ls @sdcorejs/nestjs typeorm @nestjs/platform-express bullmq
npm audit --omit=dev
```

Allow access to `raw.githubusercontent.com` or mirror the exact artifacts. If the host explicitly
pins the older archives, align those direct dependencies with the new package's peer URLs in
the same change. Check the lockfile and run the application's own integration tests. Avoid
`--legacy-peer-deps`, duplicated ORM instances and forced resolution.

## Upgrade the system tables

Back up the database, stop old writers, drain workers and reconcile abandoned runs first. On
existing PostgreSQL tables, run the matching migrations from `@sdcorejs/nestjs/features` in the
host DataSource inside transactions. Keep `synchronize: false` in production. For a new database,
generate a baseline from the current entities. Run only the migrations for tables you already use.

| Existing table | Migration | Change |
| --- | --- | --- |
| `job-scheduler` | `JobRunLease1797100000000` | Stores deadlines, tenant, attempt and execution times. Blocks while a row is `RUNNING`. |
| `action-history` | `AuditLogResources1797100000001` | Converts resource and actor UUIDs to text and adds event metadata. The event primary key remains UUID. |
| `uploaded_file` | `FileAttachments1797100000002` | Adds `attachmentCount` and `file_attachment`. Required even if the new policy is off. |

Preserve single-owner assignments. The migration cannot infer authoritative resource ownership
or roles. When converting them, verify the owner and update the active links and counts in the
same transaction. Stop all writers again before a rollback. The down migrations reject incompatible
data. Reconcile new job runs, audit events and attachments first, or restore a consistent backup.

## Property names and action flags

Use canonical TypeORM paths for queries, raw object updates and serialization. Existing database
column names stay in place. Legacy accessors work on loaded instances. A plain JSON object does
not include prototype getters. `import()` now returns entities with mapped property names and excludes
`select: false` values. Map response DTOs explicitly if clients still need the old keys. File service
results retain their old expiration keys alongside the canonical deadlines.

| Previous property | Current property |
| --- | --- |
| `modifiedAt`, `modifiedBy` | `updatedAt`, `updatedBy` |
| `creator`, `modifier` | `createdBySnapshot`, `updatedBySnapshot` |
| `expiredAt`, `uploadExpiredAt`, `urlExpiredAt` | `expiresAt`, `uploadExpiresAt`, `urlExpiresAt` |
| `deletable`, `restorable` | `canDelete`, `canRestore` |

An event uses the past tense, such as `createdAt` or `deletedAt`. A deadline uses `expiresAt`
even after that instant has passed. Use `canUpdate` for permission to save a change and `isEditable`
for presentation state. Set `requireCanUpdate: true` on the service after updating its trusted DTO
mapper. Host code enforces domain actions such as `canApprove`.

## Adopt one resource at a time

Existing controllers retain four routes, UUID detail validation, hard delete, filtered DTO
batches and HTTP 200 with `{ data: null }` for delete. That response alone cannot distinguish
an empty filtered batch from deletion. The ordinary `update` method remains available. Existing feature tables require host migrations before starting 1.4.

- Set `mutationPolicy: 'strict'` on `BaseService` for resources where every requested DTO must
  permit the operation. Missing rows return 404, a denied DTO returns 403 and a write reporting
  no change returns 409. `BaseRepository.withLockedIds` locks the visible rows in ID order using
  the transaction that writes them. Custom adapters must implement the locking hook for this
  concurrency guarantee. Without it the service enforces the policy on the returned snapshot.
- Set `deleteMode: 'soft'` on `BaseController` to delegate the existing DELETE route to the
  service's soft delete. Add a nullable `@DeleteDateColumn()` via migration first. Define
  `canDelete` and `canRestore` from domain state and enforce caller permissions separately.
- To adopt `idType: 'integer'`, declare an integer primary property named `id`. Accepted IDs are
  1 through 2147483647 or canonical decimal strings. ID searches are exact. Explicit creates
  insert a new row and fail on duplicate keys. Each other primary column must be a required
  `@Scoped()` property resolved to one scalar. General composite keys, bigint and arbitrary
  business codes need a dedicated adapter. Keep `Dto` for string IDs or use `Dto<number>`.
  Integer history requires a registered recorder. The migrated `AuditLogService` stores decimal strings and trusted resource scope using the caller's runner.
- To protect an update, migrate and backfill a top-level `@VersionColumn()` first. Pass the
  client's last observed version to `updateVersioned`. Allowed versions are integers from
  0 through 2147483646. A successful conditional write increments once. Stale, archived,
  missing and inaccessible rows share a 412 response when the SQL predicate matches nothing.
  Reject or translate missing HTTP preconditions in the host. Keep primary, version, scope and
  deletion fields out of the patch. All competing writers must observe the version contract.

## Transaction ownership

Every service read and write accepts a caller transaction. For `updateVersioned` the runner
belongs in the options object. Other mutations take it as the last argument. A released, inactive,
foreign or improperly bound runner is rejected before the mutation. A supplied runner always
belongs to its caller. Propagate errors to the owner and roll back the entire unit of work.

```ts
import { runInTransaction } from '@sdcorejs/nestjs/core';

await runInTransaction(dataSource, async transaction => {
  await service.updateVersioned(id, { title }, { expectedVersion, transaction });
  await service.softDelete(previousId, transaction);
});
```

Supply an active runner as the third argument to join a transaction. Nested calls then share
one lifecycle without a new savepoint. [Compiled example](https://github.com/sdcorejs/sdcorejs-nestjs/blob/main/examples/src/transaction.example.ts).

## Session authentication

Keep the JWT guard for JWT endpoints. For a host-managed session, run the host guard first,
verify the credential and membership, then call `ContextService.setIdentity` with source
`'verified-principal'`. Use `VerifiedPermissionGuard` from `@sdcorejs/nestjs/auth` after that
guard. It requires an authenticated user in the current context, honors permission decorators,
and loads the strategy when permissions are omitted. An explicit empty array grants no codes.
Request headers and a bare request user object do not establish this identity. Recheck record
access and revocation in the business transaction where needed.

## Rollout

Check same-ID tenants, concurrent writes from two tabs, forbidden mixed batches and rollback
of both data and history. Test current JWT routes alongside session routes. Keep 1.3.1 consumers
on the old contract until their own schema and client paths are ready. Reverting the package does
not remove any database columns that your application migrated.

## Patch 1.4.1

Applications with an existing repository method named `updateRow` can keep its name and signature.
Core isolates its internal write path. The four standard `Dto` action flags now have source
declarations for contract generators. Keep using `ActionFlags<'approve' | 'cancel'>` for domain
verbs. A generator that processes mapped types must also handle symbols without a declaration.
Regenerate contracts and compare them with your clients. This patch requires no schema migration.
