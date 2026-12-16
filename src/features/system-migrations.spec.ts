import 'reflect-metadata';
import type { QueryRunner } from 'typeorm';
import { AuditLogResources1797100000001 } from './action-history/audit-log.migration';
import { JobRunLease1797100000000 } from './job-scheduler/job-run.migration';
import { FileAttachments1797100000002 } from './uploaded-file/migrations/1797100000002-FileAttachments';
import { featureTable } from './migration-table';

function fixture(options = { type: 'postgres', schema: 'test"schema', entityPrefix: 'org_' }) {
  const query = jest.fn(async (_sql: string): Promise<object[]> => []);
  const runner = {
    connection: { options, driver: { escape: (name: string) => `"${name}"` } },
    isTransactionActive: true,
    query,
  } as unknown as QueryRunner;
  return { runner, query };
}

describe('PostgreSQL feature upgrades', () => {
  const migrations = [new JobRunLease1797100000000(), new AuditLogResources1797100000001(), new FileAttachments1797100000002()];
  it('refuses a different driver and quotes each identifier', () => {
    expect(featureTable(fixture().runner, 'uploaded_file')).toEqual('"test""schema"."org_uploaded_file"');
    expect(() => featureTable(fixture({ type: 'mysql', schema: 's', entityPrefix: '' }).runner, 'uploaded_file')).toThrow(/PostgreSQL/);
  });
  it.each(migrations)('requires an active transaction for both directions of %p', async (migration) => {
    const { runner, query } = fixture();
    Object.assign(runner, { isTransactionActive: false });
    await expect(migration.up(runner)).rejects.toThrow(/transaction/);
    await expect(migration.down(runner)).rejects.toThrow(/transaction/);
    expect(query).not.toHaveBeenCalled();
  });
  it.each(migrations)('uses the host schema and locks before checking rollback data for %p', async (migration) => {
    const { runner, query } = fixture();
    await migration.up(runner);
    expect(query.mock.calls.some(([sql]) => sql.startsWith('ALTER TABLE "test""schema"."org_'))).toBe(true);
    query.mockClear();
    await migration.down(runner);
    expect(query.mock.calls[0][0]).toMatch(/^LOCK TABLE "test""schema"."org_/);
    expect(query.mock.calls.at(-1)?.[0]).toContain('DROP COLUMN');
  });
  it.each(migrations)('keeps new rows intact on a lossy downgrade of %p', async (migration) => {
    const { runner, query } = fixture();
    query.mockImplementation(async (sql) => (sql.startsWith('SELECT 1') && !sql.includes("status='RUNNING'") ? [{}] : []));
    await expect(migration.down(runner)).rejects.toThrow(/reconcile/i);
    expect(query.mock.calls.every(([sql]) => !sql.includes('DROP'))).toBe(true);
  });
  it('drains leases before modifying the table', async () => {
    const { runner, query } = fixture();
    query.mockImplementation(async (sql) => (sql.startsWith('SELECT 1') ? [{}] : []));
    await expect(migrations[0].up(runner)).rejects.toThrow(/Drain/);
    expect(query.mock.calls.every(([sql]) => !sql.includes('ALTER TABLE'))).toBe(true);
  });
});
