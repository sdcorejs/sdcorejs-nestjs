import type { DataSource, QueryRunner } from 'typeorm';

export class InactiveMutationTransactionError extends Error {
  constructor() {
    super('A caller-supplied QueryRunner must be active, unreleased, and bound to the same DataSource and manager');
    this.name = 'InactiveMutationTransactionError';
  }
}

export function isActiveRunner(ds: DataSource, qr: QueryRunner): boolean {
  return (
    !!qr &&
    qr.connection === ds &&
    qr.manager?.connection === ds &&
    qr.manager.queryRunner === qr &&
    qr.isReleased === false &&
    qr.isTransactionActive === true
  );
}

export function assertMutationRunner(ds: DataSource, qr?: QueryRunner): void {
  if (qr !== undefined && !isActiveRunner(ds, qr)) throw new InactiveMutationTransactionError();
}

/**
 * Join an existing transaction or own the full lifecycle of a new one.
 * A rejected callback must propagate to the owner so it can roll back.
 */
export async function runInTransaction<R>(ds: DataSource, work: (runner: QueryRunner) => Promise<R>, existing?: QueryRunner): Promise<R> {
  if (existing !== undefined) {
    assertMutationRunner(ds, existing);
    return work(existing);
  }
  const runner = ds.createQueryRunner();
  try {
    await runner.connect();
    await runner.startTransaction();
    const result = await work(runner);
    await runner.commitTransaction();
    return result;
  } catch (error) {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    throw error;
  } finally {
    if (!runner.isReleased) await runner.release();
  }
}
