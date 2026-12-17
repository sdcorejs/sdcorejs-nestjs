import type { MigrationInterface, QueryRunner } from 'typeorm';
import { featureTable } from '../../migration-table';

export class FileAttachments1797100000002 implements MigrationInterface {
  async up(qr: QueryRunner): Promise<void> {
    const files = featureTable(qr, 'uploaded_file');
    const links = featureTable(qr, 'file_attachment');
    await qr.query(
      `ALTER TABLE ${files} ADD COLUMN "attachmentCount" integer NOT NULL DEFAULT 0 CONSTRAINT "CHK_uploaded_file_attachment_count" CHECK ("attachmentCount" >= 0)`,
    );
    await qr.query(`CREATE TABLE ${links} (
      id uuid PRIMARY KEY, "tenantId" varchar(64) NOT NULL, "fileId" uuid NOT NULL CONSTRAINT "FK_file_attachment_file" REFERENCES ${files}(id),
      module varchar(64) NOT NULL, "resourceType" varchar(64) NOT NULL, "resourceId" varchar(256) NOT NULL,
      role varchar(64) NOT NULL, "sortOrder" integer NOT NULL DEFAULT 0, "attachedBy" uuid NOT NULL,
      "attachedAt" timestamptz NOT NULL DEFAULT now(), "detachedBy" uuid, "detachedAt" timestamptz)`);
    await qr.query(
      `CREATE UNIQUE INDEX "UQ_file_attachment_active" ON ${links} ("tenantId",module,"resourceType","resourceId",role,"fileId") WHERE "detachedAt" IS NULL`,
    );
    await qr.query(`CREATE INDEX "IDX_file_attachment_file" ON ${links} ("tenantId","fileId","detachedAt")`);
  }
  async down(qr: QueryRunner): Promise<void> {
    const links = featureTable(qr, 'file_attachment');
    await qr.query(`LOCK TABLE ${links} IN ACCESS EXCLUSIVE MODE`);
    if ((await qr.query(`SELECT 1 FROM ${links} LIMIT 1`)).length)
      throw new Error('Reconcile and export attachment history before reverting');
    await qr.query(`DROP TABLE ${links}`);
    await qr.query(`ALTER TABLE ${featureTable(qr, 'uploaded_file')} DROP COLUMN "attachmentCount"`);
  }
}
