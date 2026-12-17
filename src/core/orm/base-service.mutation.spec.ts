import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { BaseService } from './base-service';
import type { IBaseRepository } from './base-repository.interface';
import { BaseController } from './base-controller';

type Row = { id: string; deletable: boolean; restorable: boolean };
class Service extends BaseService<Row, Row> {
  mapDTO(row: Row | null | undefined) {
    return row;
  }
}
class Controller extends BaseController<Row, Row> {}

function setup(strict = true) {
  const mock = {
    findByIds: jest.fn(async (ids: string[]) => ids.map((id) => ({ id, deletable: id !== 'b', restorable: id !== 'b' }))),
    delete: jest.fn(async () => true),
    softDelete: jest.fn(async () => true),
    restore: jest.fn(async () => true),
    import: jest.fn(async (rows) => rows),
    updateVersioned: jest.fn(async (id, patch) => ({ id, ...patch })),
  };
  const service = new Service(mock as unknown as IBaseRepository<Row>, { mutationPolicy: strict ? 'strict' : 'filter' });
  return { service, mock };
}

describe('BaseService mutation contracts', () => {
  const qr = {} as QueryRunner;
  it.each(['delete', 'softDelete', 'restore'] as const)('passes the transaction to the %s policy read and write', async (op) => {
    const { service, mock } = setup();
    await service[op]('a,a', qr);
    expect(mock.findByIds).toHaveBeenCalledWith(['a'], { withDeleted: true }, qr);
    expect(mock[op]).toHaveBeenCalledWith(['a'], qr);
    await expect(service[op]('a,b', qr)).rejects.toBeInstanceOf(ForbiddenException);
    expect(mock[op]).toHaveBeenCalledTimes(1);
    mock[op].mockResolvedValueOnce(false);
    await expect(service[op]('a', qr)).rejects.toBeInstanceOf(ConflictException);
    await expect(service[op]('', qr)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('rejects ambiguous batches and non-boolean flags in strict mode', async () => {
    const { service, mock } = setup();
    for (const id of ['a,,b', 'a, ', undefined, null, {}]) {
      await expect(service.delete(id as string)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(mock.findByIds).not.toHaveBeenCalled();
    mock.findByIds.mockResolvedValueOnce([{ id: 'a', deletable: 'false' as unknown as boolean, restorable: false }]);
    await expect(service.delete('a')).rejects.toBeInstanceOf(ForbiddenException);
    expect(mock.delete).not.toHaveBeenCalled();
  });
  it('gives can* precedence over legacy flags and rejects malformed grants', async () => {
    const { service, mock } = setup(false);
    const denied = { id: 'a', deletable: true, restorable: true, canDelete: false, canRestore: false };
    mock.findByIds
      .mockResolvedValueOnce([denied])
      .mockResolvedValueOnce([denied])
      .mockResolvedValueOnce([{ ...denied, canDelete: 'true' } as Row]);
    expect(await service.delete('a')).toEqual([]);
    expect(await service.restore('a')).toEqual([]);
    expect(await service.softDelete('a')).toEqual([]);
    expect(mock.delete).not.toHaveBeenCalled();
    const allowed = { id: 'b', deletable: false, restorable: false, canDelete: true, canRestore: true };
    mock.findByIds.mockResolvedValueOnce([allowed]).mockResolvedValueOnce([allowed]);
    expect(await service.delete('b')).toEqual([allowed]);
    expect(await service.restore('b')).toEqual([allowed]);
  });
  it('checks server-mapped canUpdate on the locked row for both update paths', async () => {
    const runner = {} as QueryRunner;
    let flag = false;
    const update = jest.fn(async (row) => row);
    const versioned = jest.fn(async (id, patch) => ({ id, ...patch }));
    const repo = {
      update,
      updateVersioned: versioned,
      withLockedIds: jest.fn(async (_ids, work) => work([{ id: 'a', canUpdate: flag }], runner)),
    };
    const svc = new Service(repo as unknown as IBaseRepository<Row>, { requireCanUpdate: true });
    await expect(svc.update('a', { canUpdate: true } as Partial<Row>)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.updateVersioned('a', {}, { expectedVersion: 1 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
    expect(versioned).not.toHaveBeenCalled();
    flag = true;
    await svc.update('a', {});
    await svc.updateVersioned('a', {}, { expectedVersion: 1 });
    expect(update).toHaveBeenCalledWith({ id: 'a' }, runner);
    expect(versioned).toHaveBeenCalledWith('a', {}, { expectedVersion: 1, transaction: runner });
    await expect(new Service({} as IBaseRepository<Row>, { requireCanUpdate: true }).update('a', {})).rejects.toThrow(/withLockedIds/);
  });
  it('passes caller transactions through import and conditional updates', async () => {
    const { service, mock } = setup();
    await service.import([{ id: 'a' }], qr);
    expect(mock.import).toHaveBeenCalledWith([{ id: 'a' }], qr);
    const options = { expectedVersion: 2, transaction: qr };
    await service.updateVersioned('a', { deletable: true }, options);
    expect(mock.updateVersioned).toHaveBeenCalledWith('a', { deletable: true }, options);
  });
  it('requires an implementation for a conditional update', async () => {
    const svc = new Service({} as IBaseRepository<Row>);
    await expect(svc.updateVersioned('a', {}, { expectedVersion: 1 })).rejects.toThrow(/updateVersioned/);
  });
  it('uses the selected delete mode, preserving the existing hard-delete response by default', async () => {
    const { service, mock } = setup();
    const soft = new Controller(service, { deleteMode: 'soft' });
    await expect(soft.delete('b')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(soft.delete('a')).resolves.toEqual({ data: null });
    expect(mock.delete).not.toHaveBeenCalled();
    expect(mock.softDelete).toHaveBeenCalledWith(['a']);
    await expect(new Controller(service).delete('a')).resolves.toEqual({ data: null });
    expect(mock.delete).toHaveBeenCalledWith(['a']);
  });
  it('still filters mixed batches for the existing service contract', async () => {
    const { service, mock } = setup(false);
    expect(await service.delete('a,b')).toHaveLength(1);
    expect(mock.delete).toHaveBeenCalledWith(['a']);
  });
});
