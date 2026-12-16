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
