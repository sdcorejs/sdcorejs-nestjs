import type { MigrationInterface, QueryRunner } from 'typeorm';
import { featureTable } from '../migration-table';

/** Stop legacy workers first. A pre-migration lease has no trustworthy duration in the database. */
export class JobRunLease1797100000000 implements MigrationInterface {
  private async drained(qr: QueryRunner): Promise<string> {
    const table = featureTable(qr, 'job-scheduler');
    await qr.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
    const active = await qr.query(`SELECT 1 FROM ${table} WHERE status='RUNNING' LIMIT 1`);
    if (active.length) throw new Error('Drain running jobs and reconcile abandoned leases before migrating');
    return table;
  }
  async up(qr: QueryRunner): Promise<void> {
    const table = await this.drained(qr);
    await qr.query(`ALTER TABLE ${table}
      ADD COLUMN "runKey" varchar(1024),
      ADD COLUMN "tenantId" varchar(128),
      ADD COLUMN "attempt" integer NOT NULL DEFAULT 1,
      ADD COLUMN "leaseDurationMs" integer,
      ADD COLUMN "leaseExpiresAt" timestamptz,
      ADD COLUMN "startedAt" timestamptz,
      ADD COLUMN "heartbeatAt" timestamptz,
      ADD COLUMN "finishedAt" timestamptz`);
    await qr.query(`CREATE INDEX "IDX_job_run_lease" ON ${table} ("status", "leaseExpiresAt")`);
  }
  async down(qr: QueryRunner): Promise<void> {
    const table = await this.drained(qr);
    if (
      (await qr.query(`SELECT 1 FROM ${table} WHERE "startedAt" IS NOT NULL OR "tenantId" IS NOT NULL OR "runKey" IS NOT NULL LIMIT 1`))
        .length
    ) {
      throw new Error('Export and reconcile new job runs before reverting their schema');
    }
    await qr.query(`ALTER TABLE ${table} DROP COLUMN "runKey", DROP COLUMN "tenantId", DROP COLUMN "attempt",
      DROP COLUMN "leaseDurationMs", DROP COLUMN "leaseExpiresAt", DROP COLUMN "startedAt",
      DROP COLUMN "heartbeatAt", DROP COLUMN "finishedAt"`);
  }
}
