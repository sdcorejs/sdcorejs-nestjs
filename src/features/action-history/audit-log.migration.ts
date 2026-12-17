import type { MigrationInterface, QueryRunner } from 'typeorm';
import { featureTable } from '../migration-table';

/** Keep legacy table/index names. Existing UUIDs become their canonical text representation. */
export class AuditLogResources1797100000001 implements MigrationInterface {
  async up(qr: QueryRunner): Promise<void> {
    const table = featureTable(qr, 'action-history');
    await qr.query(`ALTER TABLE ${table}
      ALTER COLUMN "tableId" TYPE varchar(256) USING "tableId"::text,
      ALTER COLUMN "userId" TYPE varchar(256) USING "userId"::text,
      ALTER COLUMN "type" TYPE varchar(32) USING "type"::text,
      ADD COLUMN "action" varchar(128), ADD COLUMN "actorType" varchar(16),
      ADD COLUMN "requestId" varchar(256), ADD COLUMN "correlationId" varchar(256),
      ADD COLUMN "occurredAt" timestamptz`);
  }

  async down(qr: QueryRunner): Promise<void> {
    const table = featureTable(qr, 'action-history');
    await qr.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
    // Refuse lossy downgrades. The original PostgreSQL enum is retained by up().
    if (
      (
        await qr.query(`SELECT 1 FROM ${table} WHERE "action" IS NOT NULL OR "actorType" IS NOT NULL
      OR "requestId" IS NOT NULL OR "correlationId" IS NOT NULL OR "occurredAt" IS NOT NULL LIMIT 1`)
      ).length
    ) {
      throw new Error('Export and reconcile new audit events before reverting their schema');
    }
    await qr.query(`ALTER TABLE ${table} ALTER COLUMN "tableId" TYPE uuid USING "tableId"::uuid,
      ALTER COLUMN "userId" TYPE uuid USING "userId"::uuid,
      ALTER COLUMN "type" TYPE ${featureTable(qr, 'action-history_type_enum')} USING "type"::${featureTable(qr, 'action-history_type_enum')},
      DROP COLUMN "action", DROP COLUMN "actorType", DROP COLUMN "requestId", DROP COLUMN "correlationId", DROP COLUMN "occurredAt"`);
  }
}
