import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

const format = process.argv[2];
assert.ok(['cjs', 'esm'].includes(format));
const require = createRequire(import.meta.url);
const load = (spec) => (format === 'cjs' ? require(spec) : import(spec));
const core = await load('@sdcorejs/nestjs/core');
const features = await load('@sdcorejs/nestjs/features');
const { SdCoreModule, ContextService } = await load('@sdcorejs/nestjs');
const url = new URL(process.env.CORE_TEST_DATABASE_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
assert.ok(['/core_test', '/gov_test'].includes(url.pathname));
const schema = 'core_system_' + randomUUID().replaceAll('-', '');
const db = new DataSource({
  type: 'postgres',
  url: url.href,
  schema,
  synchronize: false,
  entities: [features.JobRun, features.AuditLog, features.StoredFile, features.FileAttachment],
  extra: { max: 5, connectionTimeoutMillis: 3000, statement_timeout: 7000 },
});
const jobsTable = `"${schema}"."job-scheduler"`;
const auditTable = `"${schema}"."action-history"`;
const eventType = `"${schema}"."action-history_type_enum"`;
const filesTable = `"${schema}"."uploaded_file"`;
const denied = (e) => e.getStatus?.() === 404;

async function checkMigration() {
  // Exercise conversion of populated 1.3 columns, including a non-default PostgreSQL schema.
  const id = randomUUID();
  await db.query(`CREATE TABLE ${jobsTable} (status text)`);
  await db.query(`INSERT INTO ${jobsTable} VALUES ('RUNNING')`);
  await db.query(`CREATE TYPE ${eventType} AS ENUM ('CREATE','UPDATE','DELETE')`);
  await db.query(`CREATE TABLE ${auditTable} ("tableId" uuid, "userId" uuid, "type" ${eventType})`);
  await db.query(`INSERT INTO ${auditTable} VALUES ($1, $1, 'UPDATE')`, [id]);
  await db.query(`CREATE TABLE ${filesTable} (id uuid PRIMARY KEY)`);
  await db.query(`INSERT INTO ${filesTable} VALUES ($1)`, [id]);
  const migrations = [
    new features.JobRunLease1797100000000(),
    new features.AuditLogResources1797100000001(),
    new features.FileAttachments1797100000002(),
  ];
  const migrate = (m, direction) => db.transaction((manager) => m[direction](manager.queryRunner));
  await assert.rejects(migrate(migrations[0], 'up'), /Drain running/);
  await db.query(`UPDATE ${jobsTable} SET status = 'SUCCESS'`);
  for (const migration of migrations) await migrate(migration, 'up');
  assert.equal((await db.query(`SELECT * FROM ${filesTable}`))[0].attachmentCount, 0);
  assert.equal((await db.query(`SELECT * FROM ${auditTable}`))[0].tableId, id);
  await db.query(`INSERT INTO ${auditTable} ("tableId","type","action") VALUES ('42','CUSTOM','approve')`);
  await assert.rejects(migrate(migrations[1], 'down'), /reconcile/);
  await db.query(`DELETE FROM ${auditTable} WHERE "tableId"='42'`);
  for (const migration of migrations.reverse()) await migrate(migration, 'down');
  assert.deepEqual(await db.query(`SELECT * FROM ${auditTable}`), [{ tableId: id, userId: id, type: 'UPDATE' }]);
  await db.query(`DROP TABLE ${jobsTable}, ${auditTable}, ${filesTable}`);
  await db.query(`DROP TYPE ${eventType}`);
}

async function checkJobs(jobs) {
  const options = { code: 'sync', runKey: 'tick-1', leaseMs: 900000, heartbeatMs: 0 };
  const first = await jobs.acquire(options);
  assert.equal(first.acquired, true);
  await db.query(`UPDATE ${jobsTable} SET "modifiedAt"=clock_timestamp()-interval '5 seconds'`);
  assert.equal((await jobs.acquire({ ...options, leaseMs: 3 })).acquired, false);
  assert.equal(await jobs.renewLease(first), true);
  await db.query(`UPDATE ${jobsTable} SET "leaseExpiresAt"=clock_timestamp()-interval '1 second'`);
  assert.equal(await jobs.renewLease(first), false);
  assert.equal(await jobs.complete(first), false);
  const winners = (await Promise.all([jobs.acquire(options), jobs.acquire(options)])).filter((r) => r.acquired);
  assert.equal(winners.length, 1);
  assert.equal(winners[0].idempotencyKey, first.idempotencyKey);
  assert.notEqual(winners[0].ownerToken, first.ownerToken);
  assert.equal(await jobs.fail(first), false);
  assert.equal(await jobs.complete(winners[0]), true);
  assert.equal((await jobs.acquire(options)).acquired, false);
  const row = await db.getRepository(features.JobRun).findOneByOrFail({ id: first.id });
  assert.equal(row.attempt, 2);
  assert.ok(row.finishedAt && row.updatedAt);
  for (const tenantId of ['A', 'B']) assert.equal((await jobs.acquire({ ...options, tenantId })).acquired, true);
}

async function checkHistory(history, context) {
  const product = { resourceType: 'Product', resourceId: 42 };
  const record = { ...product, operation: 'CUSTOM', action: 'approve', after: { id: 42, password: 'hidden' } };
  await context.run({ tenant: 'A', userId: 'operator-7', requestId: 'request-1', identitySource: 'verified-principal' }, async () => {
    await assert.rejects(
      core.runInTransaction(db, async (runner) => {
        await history.record(record, runner);
        throw new Error('rollback');
      }),
      /rollback/,
    );
    assert.equal((await history.listByResource(product)).total, 0);
    await history.record(record);
    const { items, total } = await history.listByResource(product);
    assert.equal(total, 1);
    assert.equal(items[0].requestId, 'request-1');
    assert.equal(items[0].actorId, 'operator-7');
    assert.equal(items[0].resourceId, '42');
    assert.equal(items[0].after.password, '[REDACTED]');
    assert.equal(items[0].action, 'approve');
    await assert.rejects(history.listByResource({ ...product, resourceType: 'Hidden' }), denied);
  });
  await context.run({ tenant: 'B', userId: randomUUID(), identitySource: 'verified-principal' }, async () => {
    assert.equal((await history.listByResource(product)).total, 0);
  });
}

async function checkFiles(files, context) {
  const actor = { tenant: 'A', userId: randomUUID(), identitySource: 'verified-principal' };
  await context.run(actor, async () => {
    const upload = (name) => files.upload(Buffer.from(name), name, undefined, undefined, { contentType: 'text/plain' });
    const legacy = await upload('plain.txt');
    await files.changeFiles([legacy.key], [legacy.cdn]);
    assert.equal(await text((await files.download(legacy.id)).stream), 'plain.txt');
    const file = await upload('shared.txt');
    const other = await upload('other.txt');
    const a = { module: 'catalog', resourceType: 'Product', resourceId: 42, role: 'photos', fileId: file.id };
    const b = { ...a, resourceId: 43 };
    const count = async () => (await files.findById(file.id)).attachmentCount;
    await assert.rejects(files.attach({ ...a, fileId: legacy.id }), denied);
    await assert.rejects(files.attach({ ...a, role: 'denied' }), denied);
    await Promise.all([files.attach(a), files.attach(a), files.attach(b)]);
    assert.equal(await count(), 2);
    await assert.rejects(
      core.runInTransaction(db, async (runner) => {
        await files.detach(a, runner);
        throw new Error('rollback');
      }),
      /rollback/,
    );
    assert.equal(await count(), 2);
    await files.syncAttachments(b, [other.id, file.id]);
    await files.detach(a);
    assert.equal(await count(), 1);
    await assert.rejects(files.downloadAttachment(a), denied);
    await assert.rejects(files.deleteById(file.id), denied);
    await assert.rejects(files.delete([file.key]), denied);
    await assert.rejects(files.markUsed([file.id]), denied);
    await context.run({ ...actor, tenant: 'B' }, async () => {
      await assert.rejects(files.downloadAttachment(b), denied);
      await assert.rejects(files.attach(b), denied);
    });
    assert.equal(await text((await files.downloadAttachment(b)).stream), 'shared.txt');
    await files.syncAttachments(b, []);
    assert.equal(await count(), 0);
    assert.equal(await text((await files.download(file.id)).stream), 'shared.txt');
    await files.deleteById(file.id);
    await assert.rejects(files.download(file.id), denied);
  });
}

const localRoot = await mkdtemp(join(tmpdir(), 'core-storage-'));
let app;
let ownsSchema = false;
try {
  await db.initialize();
  await db.query(`CREATE SCHEMA "${schema}"`);
  ownsSchema = true;
  await checkMigration();
  await db.synchronize();
  const drift = await db.driver.createSchemaBuilder().log();
  assert.deepEqual(
    drift.upQueries.map((query) => query.query),
    [],
    'a new schema must match the feature metadata',
  );
  class App {}
  Module({
    imports: [
      TypeOrmModule.forRootAsync({ useFactory: () => db.options, dataSourceFactory: async () => db }),
      SdCoreModule.forRoot({
        jobScheduler: {},
        actionHistory: { authorizeRead: (r) => r.table === 'Product' },
        uploadedFile: {
          driver: 'local',
          localRoot,
          allowedMimeTypes: ['text/plain'],
          attachmentPolicy: ({ target }, runner) => runner.isTransactionActive && target.role === 'photos',
        },
      }),
    ],
  })(App);
  app = await NestFactory.createApplicationContext(App, { logger: false, abortOnError: false });
  const context = app.get(ContextService);
  await checkJobs(app.get(features.JobRunService));
  await checkHistory(app.get(features.AuditLogService), context);
  await checkFiles(app.get(features.FileStorageService), context);
  console.log('PostgreSQL system checks PASS', format, 'migrations / leases / audit / attachment races');
} finally {
  try {
    if (ownsSchema) await db.query(`DROP SCHEMA "${schema}" CASCADE`);
  } finally {
    await app?.close();
    if (db.isInitialized) await db.destroy();
    await rm(localRoot, { recursive: true, force: true });
  }
}
