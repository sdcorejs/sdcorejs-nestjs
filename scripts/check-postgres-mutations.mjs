import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import 'reflect-metadata';
import { Column, DataSource, DeleteDateColumn, Entity, PrimaryColumn, PrimaryGeneratedColumn, VersionColumn } from 'typeorm';

const format = process.argv[2];
assert.ok(['cjs', 'esm'].includes(format));
const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const entry = format === 'cjs' ? require.resolve('@sdcorejs/nestjs/core') : fileURLToPath(import.meta.resolve('@sdcorejs/nestjs/core'));
assert.equal(resolve(entry), resolve(root, 'dist', format, 'core', format === 'cjs' ? 'index.cjs' : 'index.mjs'));
const core = format === 'cjs' ? require('@sdcorejs/nestjs/core') : await import('@sdcorejs/nestjs/core');
const url = new URL(process.env.CORE_TEST_DATABASE_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
assert.ok(['/core_test', '/gov_test'].includes(url.pathname));

const schema = 'core_mutations_' + randomUUID().replaceAll('-', '');
class Item {}
Entity({ schema, name: 'item' })(Item);
PrimaryColumn('integer')(Item.prototype, 'id');
PrimaryColumn('varchar', { name: 'tenant_id' })(Item.prototype, 'tenant');
core.Scoped()(Item.prototype, 'tenant');
Column('varchar')(Item.prototype, 'name');
VersionColumn({ name: 'row_version' })(Item.prototype, 'revision');
DeleteDateColumn({ type: 'timestamptz', name: 'archived_at' })(Item.prototype, 'archivedAt');
class Auto {}
Entity({ schema, name: 'auto_item' })(Auto);
PrimaryGeneratedColumn()(Auto.prototype, 'id');
Column('varchar')(Auto.prototype, 'name');

class Repository extends core.BaseRepository {}
class Service extends core.BaseService {
  mapDTO(row) { return row && { ...row, canDelete: row.name !== 'keep', canRestore: true, canUpdate: row.name !== 'keep' }; }
}
const ds = new DataSource({
  type: 'postgres', url: url.href, entities: [Item, Auto], synchronize: false,
  extra: { max: 4, connectionTimeoutMillis: 2500, statement_timeout: 5000 },
});
const history = [];
const scoped = tenant => new Repository(Item, ds, {
  idType: 'integer', tenancyStrategy: { getCurrentScope: () => ({ tenant }), shouldBypass: () => false },
  logHistory: true, historyRecorder: {
    async record(e) {
      assert.equal(e.queryRunner.isTransactionActive, true);
      history.push([e.type, e.tableId, e.resourceScope.tenant]);
      await e.queryRunner.query('INSERT INTO "' + schema + '".history VALUES ($1, $2)', [e.tableId, e.resourceScope.tenant]);
    },
  },
});
const a = scoped('A');
const b = scoped('B');
const svc = new Service(a, { mutationPolicy: 'strict', requireCanUpdate: true });
const error = status => reason => reason.getStatus?.() === status;
await ds.initialize();
try {
  await ds.query('CREATE SCHEMA "' + schema + '"');
  await ds.synchronize();
  await ds.query('CREATE TABLE "' + schema + '".history (item text, tenant text)');
  const auto = new Repository(Auto, ds, { idType: 'integer' });
  const first = await auto.create({ name: 'auto' });
  assert.equal(first.id, 1);
  await assert.rejects(auto.updateVersioned(1, { name: 'x' }, { expectedVersion: 1 }), /VersionColumn/);
  await a.create({ id: 101, name: 'first' });
  await b.create({ id: 101, name: 'other' });
  await assert.rejects(a.create({ id: 101, name: 'duplicate' }), { code: '23505' });
  assert.equal((await a.detail('101')).name, 'first');
  assert.equal((await b.search('101'))[0].name, 'other');
  assert.deepEqual(history, [['CREATE', '101', 'A'], ['CREATE', '101', 'B']]);
  await assert.rejects(scoped(['A', 'B']).detail(101), core.InvalidTenancyScopeError);
  await assert.rejects(scoped(['A', 'B']).delete(101), core.InvalidTenancyScopeError);
  await assert.rejects(scoped('C').updateVersioned(101, { name: 'other' }, { expectedVersion: 1 }), error(412));
  const results = await Promise.allSettled(['left', 'right'].map(name =>
    svc.updateVersioned('101', { name }, { expectedVersion: 1 })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.getStatus(), 412);
  assert.equal((await a.detail(101)).revision, 2);
  assert.equal((await b.detail(101)).revision, 1);
  assert.equal(history.length, 3);
  await a.create({ id: 102, name: 'keep' });
  // NOWAIT makes the lock check deterministic without timing sleeps or a blocked connection.
  await a.withLockedIds([102, 101], async (items, runner) => {
    assert.equal(runner.isTransactionActive, true);
    assert.deepEqual(items.map(r => r.id), [101, 102]);
    const lock = tenant => ds.query('SELECT id FROM "' + schema + '".item WHERE id = 101 AND tenant_id = $1 FOR UPDATE NOWAIT', [tenant]);
    await assert.rejects(lock('A'), { code: '55P03' });
    assert.deepEqual(await lock('B'), [{ id: 101 }]);
  });
  await assert.rejects(svc.update(102, { name: 'bypass', canUpdate: true }), error(403));
  await assert.rejects(svc.delete('101,102'), error(403));
  await assert.rejects(svc.softDelete('101,999'), error(404));

  const rows = () => ds.query('SELECT * FROM "' + schema + '".history');
  const count = (await rows()).length;
  let outer;
  await assert.rejects(core.runInTransaction(ds, async qr => {
    outer = qr;
    await core.runInTransaction(ds, async nested => {
      assert.equal(nested, qr);
      await svc.import([{ id: 103, name: 'tmp' }], nested);
    }, qr);
    assert.equal(qr.isTransactionActive, true);
    assert.equal((await svc.detail(103, undefined, qr)).name, 'tmp');
    await svc.updateVersioned(101, { name: 'changed' }, { expectedVersion: 2, transaction: qr });
    await svc.softDelete(101, qr);
    assert.equal(await svc.detail(101, undefined, qr), null);
    await assert.rejects(svc.updateVersioned('101', { name: 'deleted' }, { expectedVersion: 3, transaction: qr }), error(412));
    await svc.restore(101, qr);
    await svc.delete(101, qr);
    assert.equal(await svc.detail(101, { withDeleted: true }, qr), null);
    assert.deepEqual(history.slice(-5).map(e=>e[0]), ['IMPORT','UPDATE','SOFT_DELETE','RESTORE','DELETE']);
    throw new Error('rollback outer');
  }), /rollback outer/);
  assert.equal(outer.isReleased, true);
  assert.equal((await rows()).length, count);
  assert.equal((await svc.detail('101')).revision, 2);
  assert.equal(await svc.detail('103'), null);
  assert.equal((await b.detail(101)).name, 'other');
  await core.runInTransaction(ds, async qr => {
    await svc.update('101', { name: 'committed' }, qr);
    await svc.softDelete(101, qr);
  });
  assert.equal(await a.detail(101), null);
  await svc.restore('101');
  assert.equal((await a.detail(101)).name, 'committed');
  assert.equal((await b.detail(101)).name, 'other');
  console.log('PostgreSQL mutation checks PASS', format, 'scoped IDs / version race / strict batch / transaction rollback + history');
} finally {
  try { await ds.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE'); }
  finally { await ds.destroy(); }
}
