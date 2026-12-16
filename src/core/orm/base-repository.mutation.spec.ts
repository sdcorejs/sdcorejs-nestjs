import { BadRequestException } from '@nestjs/common';
import type { DataSource, QueryRunner } from 'typeorm';
import { BaseRepository, InactiveMutationTransactionError } from './base-repository';
class Item {
  id!: number;
  name!: string;
}
class Repo extends BaseRepository<Item> {}
const operations: [string, (r: Repo, qr: QueryRunner) => Promise<unknown>][] = [
  ['create', (r, qr) => r.create({ name: 'item' }, qr)],
  ['import', (r, qr) => r.import([], qr)],
  ['update', (r, qr) => r.update({ id: 23 }, qr)],
  ['updateVersioned', (r, qr) => r.updateVersioned(23, { name: 'updated' }, { expectedVersion: 1, transaction: qr })],
  ['delete', (r, qr) => r.delete([], qr)],
  ['softDelete', (r, qr) => r.softDelete('23', qr)],
  ['restore', (r, qr) => r.restore('23', qr)],
];
describe('mutation runner contract', () => {
  it.each(operations)('rejects inactive, foreign, released or unbound transactions before %s', async (_op, call) => {
    const ds = { createQueryRunner: jest.fn(), getRepository: jest.fn() } as unknown as DataSource;
    const repo = new Repo(Item, ds, { idType: 'integer' });
    const runner = (connection: unknown, overrides: object = {}) => {
      const qr = { connection, isTransactionActive: true, isReleased: false, manager: {}, ...overrides };
      qr.manager = { connection, queryRunner: qr, ...('manager' in overrides ? (overrides.manager as object) : {}) };
      return qr;
    };
    for (const invalid of [
      null,
      false,
      {},
      runner({}),
      runner(ds, { isReleased: true }),
      runner(ds, { isTransactionActive: false }),
      runner(ds, { manager: { connection: {} } }),
      runner(ds, { manager: { queryRunner: {} } }),
    ]) {
      await expect(call(repo, invalid as QueryRunner)).rejects.toBeInstanceOf(InactiveMutationTransactionError);
    }
    expect(ds.createQueryRunner).not.toHaveBeenCalled();
    expect(ds.getRepository).not.toHaveBeenCalled();
  });
  it('retains UUID validation by default and rejects malformed integer IDs before access', async () => {
    const ds = { createQueryRunner: jest.fn(), getRepository: jest.fn() } as unknown as DataSource;
    await expect(new Repo(Item, ds).detail('101')).rejects.toMatchObject({ response: { code: 'core.repository.invalid-uuid' } });
    await expect(new Repo(Item, ds).updateVersioned('101', {}, { expectedVersion: 1 })).rejects.toMatchObject({
      response: { code: 'core.repository.invalid-uuid' },
    });
    const repo = new Repo(Item, ds, { idType: 'integer' });
    for (const id of ['0', '-3', '2.3', '23xy', '1e2', '01', '2147483648', '', ' 3', 0, NaN]) {
      await expect(repo.detail(id)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(repo.delete(['4', 'x'])).rejects.toBeInstanceOf(BadRequestException);
    await expect(repo.create({ id: -5 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(repo.import([{ id: -5 }])).rejects.toBeInstanceOf(BadRequestException);
    expect(ds.createQueryRunner).not.toHaveBeenCalled();
    expect(ds.getRepository).not.toHaveBeenCalled();
    expect(() => new Repo(Item, ds, { idType: 'integer', logHistory: true })).toThrow(/historyRecorder/);
  });
});
