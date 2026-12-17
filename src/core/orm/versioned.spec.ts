import { BadRequestException } from '@nestjs/common';
import { Column, Entity, PrimaryColumn, VersionColumn, type DataSource } from 'typeorm';
import { createTestDataSource } from '../../../test/fixtures/pg-mem-datasource';
import { BaseRepository, runInTransaction } from './base-repository';
import { Scoped } from './decorators/scoped.decorator';

@Entity('versioned_item')
class Item {
  @PrimaryColumn('integer') id!: number;
  @Scoped() @PrimaryColumn('text') org!: string;
  @Column('text') name!: string;
  @VersionColumn({ name: 'record_version' }) revision!: number;
}
@Entity('invalid_integer')
class WrongKey {
  @PrimaryColumn('text') id!: string;
}

@Entity('scoped_identifier')
class ScopedId {
  @Scoped() @PrimaryColumn('integer') id!: number;
  @Column('text') name!: string;
}

class Repo extends BaseRepository<Item> {
  // Consumer method with an unrelated signature. Core writes must never dispatch here.
  updateRow(label: string): string {
    return label.toUpperCase();
  }
}
describe('Versioned writes and integer identifiers', () => {
  let ds: DataSource;
  let repo: Repo;
  const history = { record: jest.fn(async () => undefined) };
  beforeAll(async () => {
    ds = await createTestDataSource([Item, WrongKey, ScopedId]);
    repo = new Repo(Item, ds, {
      idType: 'integer',
      logHistory: true,
      historyRecorder: history,
      tenancyStrategy: { getCurrentScope: () => ({ org: 'a' }), shouldBypass: () => false },
    });
  });
  afterAll(async () => ds.destroy());
  it('keeps updateRow available for subclasses without intercepting writes', async () => {
    const local = new Repo(Item, ds, {
      idType: 'integer',
      tenancyStrategy: { getCurrentScope: () => ({ org: 'other' }), shouldBypass: () => false },
    });
    expect(local.updateRow('extension')).toBe('EXTENSION');
    await local.create({ id: 80, name: 'initial' });
    await expect(local.update({ id: 80, name: 'updated' })).resolves.toMatchObject({ id: 80, name: 'updated' });
  });
  it('checks both scope and expected version, increments once, and records only the winning change', async () => {
    await repo.create({ id: 3, name: 'x' });
    expect(await repo.detail('3')).toMatchObject({ org: 'a', id: 3, revision: 1 });
    expect(await repo.search('3')).toHaveLength(1);
    expect(await repo.findByIds([3, '3'])).toHaveLength(1);
    const options = { expectedVersion: 1 };
    await runInTransaction(ds, async (qr) => {
      expect(await repo.updateVersioned(3, { name: 'y' }, { ...options, transaction: qr })).toMatchObject({ name: 'y', revision: 2 });
    });
    await expect(repo.updateVersioned(3, { name: 'stale' }, options)).rejects.toMatchObject({ status: 412 });
    await expect(repo.updateVersioned(999, { name: 'missing' }, options)).rejects.toMatchObject({ status: 412 });
    expect(history.record).toHaveBeenCalledTimes(2);
    expect(history.record).toHaveBeenLastCalledWith(expect.objectContaining({ tableId: '3', type: 'UPDATE', resourceScope: { org: 'a' } }));
  });
  it('requires an integer primary column and keeps the requested ID separate from scope', async () => {
    class WrongKeyRepo extends BaseRepository<WrongKey> {}
    class ScopedIdRepo extends BaseRepository<ScopedId> {}
    const wrong = new WrongKeyRepo(WrongKey, ds, { idType: 'integer' });
    await expect(wrong.detail(1)).rejects.toThrow(/integer primary column/);
    const scoped = new ScopedIdRepo(ScopedId, ds, {
      idType: 'integer',
      tenancyStrategy: { getCurrentScope: () => ({ id: 2 }), shouldBypass: () => false },
    });
    await ds.getRepository(ScopedId).insert({ id: 2, name: 'before' });
    await expect(scoped.update({ id: 1, name: 'after' })).rejects.toMatchObject({ code: 'TENANCY_SCOPE_INVALID' });
    expect(await ds.getRepository(ScopedId).findOneBy({ id: 2 })).toMatchObject({ name: 'before' });
  });
  it('rejects invalid, missing or overflowing expected versions', async () => {
    for (const expectedVersion of [NaN, -1, 1.2, 2147483647, undefined]) {
      await expect(repo.updateVersioned('3', {}, { expectedVersion: expectedVersion as number })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });
  it('rejects managed fields and a multi-value primary scope', async () => {
    await expect(repo.updateVersioned('3', { revision: 3 }, { expectedVersion: 2 })).rejects.toMatchObject({ status: 400 });
    await expect(repo.updateVersioned('3', { id: 5 }, { expectedVersion: 2 })).rejects.toMatchObject({ status: 400 });
    await expect(repo.updateVersioned('3', { org: 'b' }, { expectedVersion: 2 })).rejects.toMatchObject({
      code: 'TENANCY_SCOPE_IMMUTABLE',
    });
    const multi = new Repo(Item, ds, {
      idType: 'integer',
      tenancyStrategy: { getCurrentScope: () => ({ org: ['a', 'b'] }), shouldBypass: () => false },
    });
    await expect(multi.detail(3)).rejects.toMatchObject({ code: 'TENANCY_SCOPE_INVALID' });
  });
});
