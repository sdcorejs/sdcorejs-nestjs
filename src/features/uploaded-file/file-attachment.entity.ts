import { UploadedFile } from './uploaded-file.entity';
import { ForeignKey, Column, Entity, Index, PrimaryColumn, type QueryRunner } from 'typeorm';
import type { RequestContext } from '../../core/context/types';
import type { UploadedFileScope } from './types';

export interface FileAttachmentTarget {
  module: string;
  resourceType: string;
  resourceId: string | number;
  role: string;
}

export type FileAttachmentPolicy = (
  request: {
    operation: 'attach' | 'detach' | 'sync' | 'download';
    context: Readonly<RequestContext>;
    scope: Readonly<UploadedFileScope>;
    target: Readonly<FileAttachmentTarget & { resourceId: string }>;
    fileIds: readonly string[];
  },
  transaction: QueryRunner,
) => Promise<boolean> | boolean;

/** Immutable assignment identity. Detach closes a link and never deletes the stored file. */
@Entity('file_attachment')
@Index('UQ_file_attachment_active', ['tenantId', 'module', 'resourceType', 'resourceId', 'role', 'fileId'], {
  unique: true,
  where: '"detachedAt" IS NULL',
})
@Index('IDX_file_attachment_file', ['tenantId', 'fileId', 'detachedAt'])
export class FileAttachment {
  @PrimaryColumn('uuid') id!: string;
  @Column({ type: 'varchar', length: 64, update: false }) tenantId!: string;
  @ForeignKey(() => UploadedFile, 'id', { name: 'FK_file_attachment_file' })
  @Column({ type: 'uuid', update: false })
  fileId!: string;
  @Column({ type: 'varchar', length: 64, update: false }) module!: string;
  @Column({ type: 'varchar', length: 64, update: false }) resourceType!: string;
  @Column({ type: 'varchar', length: 256, update: false }) resourceId!: string;
  @Column({ type: 'varchar', length: 64, update: false }) role!: string;
  @Column({ type: 'integer', default: 0 }) sortOrder!: number;
  @Column({ type: 'uuid', update: false }) attachedBy!: string;
  @Column({ type: 'timestamptz', update: false, default: () => 'now()' }) attachedAt!: Date;
  @Column({ type: 'uuid', nullable: true }) detachedBy!: string | null;
  @Column({ type: 'timestamptz', nullable: true }) detachedAt!: Date | null;
}
