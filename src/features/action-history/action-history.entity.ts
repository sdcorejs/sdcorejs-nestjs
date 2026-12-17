import { Column, CreateDateColumn, Entity, Generated, Index, PrimaryColumn } from 'typeorm';
import { ActionHistoryType, type AuditActorType } from '../action-history/types';

/**
 * Standalone audit-trail row (manual action log with before/after snapshots), distinct from the
 * entity-change `AuditSubscriber` in `@sdcorejs/nestjs/core`. Consumers must register this entity
 * in their TypeORM datasource `entities` array for the repository to resolve.
 */
@Entity('action-history')
@Index(['tenantCode', 'table', 'tableId', 'createdAt'])
export class ActionHistory {
  @PrimaryColumn({ type: 'uuid' })
  @Generated('uuid')
  id!: string;

  /** Trusted tenant attributed from the persisted resource scope. */
  @Column({ type: 'varchar', length: 64, update: false })
  tenantCode!: string;

  @Column({ type: 'varchar', length: 256, update: false })
  table!: string;

  @Column({ type: 'varchar', length: 256, update: false })
  @Index()
  tableId!: string;

  @Column({ type: 'varchar', length: 256, update: false, nullable: true })
  userId!: string | null;

  @Column({ type: 'varchar', length: 64, update: false, nullable: true })
  username!: string | null;

  @Column({ type: 'varchar', length: 256, update: false, nullable: true })
  fullName!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true, update: false })
  action!: string | null;

  @Column({ type: 'varchar', length: 16, nullable: true, update: false })
  actorType!: AuditActorType | null;

  @Column({ type: 'varchar', length: 256, nullable: true, update: false })
  requestId!: string | null;

  @Column({ type: 'varchar', length: 256, nullable: true, update: false })
  correlationId!: string | null;

  @Column({ type: 'timestamptz', nullable: true, update: false })
  occurredAt!: Date | null;

  @Column({ type: 'varchar', length: 32, update: false })
  type!: ActionHistoryType;

  @Column({ type: 'jsonb', update: false, nullable: true })
  fromData!: unknown;

  @Column({ type: 'jsonb', update: false, nullable: true })
  toData!: unknown;

  @Column({ type: 'varchar', length: 1024, nullable: true, update: false })
  note!: string | null;

  @CreateDateColumn()
  createdAt!: Date;

  get resourceType() {
    return this.table;
  }
  get resourceId() {
    return this.tableId;
  }
  get tenantId() {
    return this.tenantCode;
  }
  get operation() {
    return this.type;
  }
  get actorId() {
    return this.userId;
  }
  get actorName() {
    return this.fullName ?? this.username ?? null;
  }
  get before() {
    return this.fromData;
  }
  get after() {
    return this.toData;
  }
  get reason() {
    return this.note;
  }
}
