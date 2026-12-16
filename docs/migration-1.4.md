# Upgrade from 1.3.1 to 1.4.0

## Install and check the dependency tree

Use Node.js 20, 22 or 24 and NestJS 11. npm installs three shared peers from immutable
GitHub archives. TypeORM 0.3.31 now selects glob 14.0.9. The NestJS 11.2.8 Express adapter
retains multer 2.5.0. BullMQ 5.81.6 moves from a bundled dependency to a shared peer and
selects semver 7.8.6. These repacks retain upstream runtime code. Verify the provenance
and SHA-512 records in [the manifest](https://github.com/sdcorejs/sdcorejs-nestjs/blob/main/backports/manifest.json).

```sh
npm install @sdcorejs/nestjs@1.4.0
npm ls @sdcorejs/nestjs typeorm @nestjs/platform-express bullmq
npm audit --omit=dev
```

Allow access to `raw.githubusercontent.com` or mirror the exact artifacts. If the host explicitly
pins the older archives, align those direct dependencies with the new package's peer URLs in
the same change. Check the lockfile and run the application's own integration tests. Avoid
`--legacy-peer-deps`, duplicated ORM instances and forced resolution.

## Adopt one resource at a time

Existing controllers retain four routes, UUID detail validation, hard delete, filtered DTO
batches and HTTP 200 with `{ data: null }` for delete. That response alone cannot distinguish
an empty filtered batch from deletion. Existing schemas and the ordinary `update` method
continue to work. No migration runs automatically.

- Set `mutationPolicy: 'strict'` on `BaseService` for resources where every requested DTO must
  permit the operation. Missing rows return 404, a denied DTO returns 403 and a write reporting
  no change returns 409. `BaseRepository.withLockedIds` locks the visible rows in ID order using
  the transaction that writes them. Custom adapters must implement the locking hook for this
  concurrency guarantee. Without it the service enforces the policy on the returned snapshot.
- Set `deleteMode: 'soft'` on `BaseController` to delegate the existing DELETE route to the
  service's soft delete. Add a nullable `@DeleteDateColumn()` via migration first. Define
  `deletable` and `restorable` from domain state and enforce caller permissions separately.
- To adopt `idType: 'integer'`, declare an integer primary property named `id`. Accepted IDs are
  1 through 2147483647 or canonical decimal strings. ID searches are exact. Explicit creates
  insert a new row and fail on duplicate keys. Each other primary column must be a required
  `@Scoped()` property resolved to one scalar. General composite keys, bigint and arbitrary
  business codes need a dedicated adapter. Keep `Dto` for string IDs or use `Dto<number>`.
  The built-in history table uses UUIDs. For integer history, supply an explicit `historyRecorder`
  that persists decimal string keys and the resource scope using the provided runner.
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
