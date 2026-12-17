import { Column, CreateDateColumn, Entity, Generated, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { JobSchedulerStatus, JobSchedulerType } from '../job-scheduler/types';

/**
 * Distributed cron-lock row. The UNIQUE `lockKey` is the lock: concurrent nodes racing the same
 * scheduled run all try to insert the same `lockKey`; the DB lets exactly one succeed (the winner
 * runs the job), the rest hit a conflict and skip. Register this entity in the consumer datasource.
 */
@Entity('job-scheduler')
@Index(['code'])
@Index(['status', 'updatedAt'])
@Index('IDX_job_run_lease', ['status', 'leaseExpiresAt'])
export class JobScheduler {
  @PrimaryColumn({ type: 'uuid' })
  @Generated('uuid')
  id!: string;

  /** Versioned SHA-256 of the canonical type/code/runKey tuple. Unique → enforces single-winner. */
  @Column({ type: 'varchar', length: 320, update: false, unique: true })
  lockKey!: string;

  @Column({ type: 'varchar', length: 64, update: false })
  code!: string;

  @Column({ type: 'varchar', length: 256, update: false, nullable: true })
  name!: string | null;

  @Column({ type: 'varchar', length: 1024, nullable: true })
  runKey!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true, update: false })
  tenantId!: string | null;

  @Column({ type: 'integer', default: 1 })
  attempt!: number;

  @Column({ type: 'integer', nullable: true })
  leaseDurationMs!: number | null;

  @Column({ type: 'timestamptz', nullable: true })
  leaseExpiresAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  heartbeatAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;

  @Column({ type: 'enum', enum: JobSchedulerType, update: false })
  type!: JobSchedulerType;

  @Column({ type: 'enum', enum: JobSchedulerStatus })
  status!: JobSchedulerStatus;

  /** Rotated on every acquire/reclaim; stale workers cannot mutate a lease without it. */
  @Column({ type: 'uuid' })
  ownerToken!: string;

  @Column({ type: 'jsonb', nullable: true })
  data!: Record<string, unknown> | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn({ name: 'modifiedAt' })
  updatedAt!: Date;

  /** @deprecated Use updatedAt. */
  get modifiedAt(): Date {
    return this.updatedAt;
  }
  set modifiedAt(value: Date) {
    this.updatedAt = value;
  }

  get jobKey(): string {
    return this.code;
  }
  get jobName(): string | null {
    return this.name;
  }
  get triggerType(): JobSchedulerType {
    return this.type;
  }
}
