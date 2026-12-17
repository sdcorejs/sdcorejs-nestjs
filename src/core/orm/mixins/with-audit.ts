import 'reflect-metadata';
import { Column } from 'typeorm';
import type { ClassRef } from '../types/class-ref.types';
import type { UserSnapshot } from '../types/user-snapshot.types';
import { WithTimestamps } from './with-timestamps';

/** Metadata key set on classes that opt into audit filling via `WithAudit`. */
export const AUDIT_ENABLED_METADATA = 'sdcore:audit:enabled';

/**
 * Mixin that adds `WithTimestamps` plus `createdBy`, `updatedBy` and optional actor snapshots.
 * Marks the class with metadata `sdcore:audit:enabled = true` so `AuditSubscriber` knows
 * to invoke `IAuditStrategy.onCreate / onUpdate / onSoftDelete` on its instances.
 *
 * @example
 * class Product extends WithAudit(BaseEntity) {}
 */
export function WithAudit<TBase extends ClassRef<object>>(Base: TBase) {
  const Timestamped = WithTimestamps(Base);

  abstract class Audited extends Timestamped {
    @Column({ type: 'uuid', nullable: true, update: false })
    createdBy?: string | null;

    @Column({ type: 'uuid', name: 'modifiedBy', nullable: true })
    updatedBy?: string | null;

    @Column({ type: 'jsonb', name: 'creator', nullable: true, update: false })
    createdBySnapshot?: UserSnapshot | null;

    @Column({ type: 'jsonb', name: 'modifier', nullable: true })
    updatedBySnapshot?: UserSnapshot | null;

    /** @deprecated Use updatedBy. */
    get modifiedBy() {
      return this.updatedBy;
    }
    set modifiedBy(value) {
      this.updatedBy = value;
    }
    /** @deprecated Use createdBySnapshot. */
    get creator() {
      return this.createdBySnapshot;
    }
    set creator(value) {
      this.createdBySnapshot = value;
    }
    /** @deprecated Use updatedBySnapshot. */
    get modifier() {
      return this.updatedBySnapshot;
    }
    set modifier(value) {
      this.updatedBySnapshot = value;
    }
  }

  Reflect.defineMetadata(AUDIT_ENABLED_METADATA, true, Audited);
  return Audited;
}

/**
 * Detects whether `target` (or any class in its prototype chain) was produced by
 * the `WithAudit` mixin. Used by `AuditSubscriber` and `BaseRepository.import`.
 */
export function isAuditEnabled(target: ClassRef | undefined): boolean {
  if (!target) return false;
  return Reflect.getMetadata(AUDIT_ENABLED_METADATA, target) === true;
}
