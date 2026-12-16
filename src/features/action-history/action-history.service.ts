import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ValidationUtilities } from '@sdcorejs/utils/fns';
import { assertMutationRunner } from '../../core/orm/transaction';
import type { QueryRunner, Repository } from 'typeorm';
import { ContextService } from '../../core/context/context.service';
import type { RequestContext } from '../../core/context/types';
import { apiError } from '../../core/orm/types/api-response.types';
import type { HistoryEntry, IHistoryRecorder } from '../../core/orm/history';
import { ActionHistory } from './action-history.entity';
import {
  ACTION_HISTORY_ACTOR_RESOLVER,
  ACTION_HISTORY_SECURITY_OPTIONS,
  type ActionHistoryActorResolver,
  type AuditLogInput,
  type AuditLogEntry,
  type AuditLogQuery,
  type ActionHistoryDTO,
  type ActionHistoryPage,
  type ActionHistoryQuery,
  type ActionHistorySaveReq,
  type ActionHistorySecurityOptions,
  ActionHistoryType,
} from './types';

const DEFAULT_MAX_PAGE_SIZE = 100;
const ABSOLUTE_MAX_PAGE_SIZE = 200;
const ABSOLUTE_MAX_OFFSET = 100_000;
const MAX_RESOURCE_TABLE_PATH_LENGTH = 256;
const MAX_SNAPSHOT_DEPTH = 32;
const MAX_SNAPSHOT_NODES = 10_000;
const MAX_SNAPSHOT_UTF8_BYTES = 1024 * 1024;
const REDACTED = '[REDACTED]';
const UNSAFE_SNAPSHOT_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const { isUuid } = ValidationUtilities;

function resourceKey(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 256 ||
    value !== value.trim() ||
    Array.from(value).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
  )
    return undefined;
  return isUuid(value) ? value.toLowerCase() : value;
}
const DEFAULT_SENSITIVE_FIELDS = new Set([
  'password',
  'passwd',
  'secret',
  'clientsecret',
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authorization',
  'apikey',
  'accesskey',
  'privatekey',
  'credential',
]);
const SENSITIVE_FIELD_MARKERS = [
  'password',
  'passwd',
  'secret',
  'token',
  'privatekey',
  'apikey',
  'accesskey',
  'credential',
  'authorization',
] as const;

/** Thrown on write paths when an audit row cannot be assigned to a trusted tenant. */
export class MissingActionHistoryTenantError extends Error {
  constructor() {
    super('A trusted tenant context is required to write action history');
    this.name = 'MissingActionHistoryTenantError';
  }
}

/** Thrown when persisted resource scope cannot be mapped to one trustworthy history tenant. */
export class MissingActionHistoryResourceTenantError extends Error {
  constructor() {
    super('Persisted resource scope could not be resolved to an action-history tenant');
    this.name = 'MissingActionHistoryResourceTenantError';
  }
}

/** Thrown before persistence when an audit snapshot exceeds the fixed defensive traversal budget. */
export class ActionHistorySnapshotLimitError extends Error {
  constructor() {
    super('Action-history snapshot exceeds the safe depth, node, or UTF-8 byte limit');
    this.name = 'ActionHistorySnapshotLimitError';
  }
}

/** Thrown before persistence when a snapshot contains accessors or prototype-sensitive keys. */
export class ActionHistoryUnsafeSnapshotError extends Error {
  constructor() {
    super('Action-history snapshot contains an unsafe property');
    this.name = 'ActionHistoryUnsafeSnapshotError';
  }
}

const normalizeField = (field: string): string => field.toLowerCase().replace(/[^a-z0-9]/g, '');
const isSensitiveField = (field: string): boolean => {
  const normalized = normalizeField(field);
  return DEFAULT_SENSITIVE_FIELDS.has(normalized) || SENSITIVE_FIELD_MARKERS.some((marker) => normalized.includes(marker));
};

/**
 * Records and queries tenant-scoped action-history rows. Reads are denied unless the configured
 * resource authorization policy explicitly allows the current trusted context.
 */
@Injectable()
export class ActionHistoryService implements IHistoryRecorder {
  constructor(
    @InjectRepository(ActionHistory) private readonly repository: Repository<ActionHistory>,
    @Optional() @Inject(ContextService) private readonly context?: ContextService,
    @Optional() @Inject(ACTION_HISTORY_ACTOR_RESOLVER) private readonly resolveActor?: ActionHistoryActorResolver,
    @Optional()
    @Inject(ACTION_HISTORY_SECURITY_OPTIONS)
    private readonly security: ActionHistorySecurityOptions = {},
  ) {}

  async create<T = unknown>(req: ActionHistorySaveReq<T>, queryRunner?: QueryRunner): Promise<void> {
    await this.persist(req, this.requireTenant(), queryRunner);
  }

  private async persist<T = unknown>(req: ActionHistorySaveReq<T>, tenantCode: string, queryRunner?: QueryRunner): Promise<void> {
    if (queryRunner !== undefined) assertMutationRunner(this.repository.manager.connection, queryRunner);
    const key = resourceKey(req.tableId);
    if (
      !key ||
      typeof req.table !== 'string' ||
      !req.table.trim() ||
      req.table.length > MAX_RESOURCE_TABLE_PATH_LENGTH ||
      !Object.values(ActionHistoryType).includes(req.type) ||
      (req.action !== undefined && (typeof req.action !== 'string' || !req.action.trim() || req.action.length > 128))
    ) {
      throw new TypeError('Invalid audit event descriptor');
    }
    const requestContext = this.context?.store ?? {};
    const actor = this.context ? (this.resolveActor?.(this.context) ?? { userId: this.context.userId }) : {};
    const entity = this.repository.create({
      table: req.table.trim(),
      tableId: key,
      type: req.type,
      note: req.note,
      action: req.action?.trim() ?? req.type,
      occurredAt: req.occurredAt ?? new Date(),
      actorType: actor.actorType ?? (actor.userId ? 'USER' : 'SYSTEM'),
      requestId: requestContext.requestId ?? null,
      correlationId: requestContext.correlationId ?? null,
      tenantCode,
      fromData: this.sanitizeSnapshot(req.fromData, requestContext),
      toData: this.sanitizeSnapshot(req.toData, requestContext),
      userId: actor.userId,
      username: actor.username,
      fullName: actor.fullName,
    });
    if (queryRunner) {
      await queryRunner.manager.getRepository(ActionHistory).save(entity);
    } else {
      await this.repository.save(entity);
    }
  }

  /** {@link IHistoryRecorder} entry point called by scoped repository mutations. */
  async record(entry: HistoryEntry | AuditLogInput, transaction?: QueryRunner): Promise<void> {
    if ('resourceType' in entry) {
      return this.create(
        {
          table: entry.resourceType,
          tableId: resourceKey(entry.resourceId) ?? '',
          type: entry.operation as ActionHistoryType,
          action: entry.action,
          fromData: entry.before,
          toData: entry.after,
          note: entry.reason,
          occurredAt: entry.occurredAt,
        },
        transaction,
      );
    }
    if (transaction !== undefined && entry.queryRunner !== undefined && transaction !== entry.queryRunner)
      throw new Error('Conflicting audit transactions');
    const tenantCode = this.resolveHistoryTenant(entry);
    await this.persist(
      {
        table: entry.table,
        tableId: entry.tableId,
        type: entry.type as ActionHistoryType,
        fromData: entry.fromData,
        toData: entry.toData,
      },
      tenantCode,
      transaction ?? entry.queryRunner,
    );
  }

  /**
   * Return one authorized resource's history. Tenant, resource type and resource id are all part of
   * the database predicate; missing and unauthorized resources share the same 404 response.
   */
  async all<T = unknown>(query: ActionHistoryQuery): Promise<ActionHistoryPage<T>> {
    if (
      !query ||
      typeof query !== 'object' ||
      typeof query.tableId !== 'string' ||
      (!isUuid(query.tableId.trim()) && !/^[1-9][0-9]{0,19}$/.test(query.tableId.trim()))
    )
      this.notFound();
    const [entities, total] = await this.readPage({ ...query, tableId: query.tableId.trim() });
    return { items: entities.map((entity) => this.mapDTO<T>(entity)), total };
  }

  async listByResource<T = unknown>(query: AuditLogQuery): Promise<{ items: AuditLogEntry<T>[]; total: number }> {
    const [rows, total] = await this.readPage({
      table: query?.resourceType,
      tableId: resourceKey(query?.resourceId) ?? '',
      pageNumber: query?.pageNumber,
      pageSize: query?.pageSize,
    });
    return {
      total,
      items: rows.map((row) => ({
        id: row.id,
        tenantId: row.tenantCode,
        resourceType: row.table,
        resourceId: row.tableId,
        operation: row.type,
        action: row.action ?? row.type,
        actorType: row.actorType ?? (row.userId ? 'USER' : 'SYSTEM'),
        actorId: row.userId ?? null,
        actorName: row.fullName ?? row.username ?? null,
        before: row.fromData as T,
        after: row.toData as T,
        reason: row.note ?? undefined,
        requestId: row.requestId ?? null,
        correlationId: row.correlationId ?? null,
        occurredAt: (row.occurredAt ?? row.createdAt).toISOString(),
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  private async readPage(query: ActionHistoryQuery): Promise<[ActionHistory[], number]> {
    const table = typeof query.table === 'string' ? query.table.trim() : '';
    const tableId = resourceKey(query.tableId);
    if (!table || table.length > MAX_RESOURCE_TABLE_PATH_LENGTH || !tableId) this.notFound();
    const tenantCode = this.currentTenant();
    if (!tenantCode) this.notFound();

    const context = this.context?.store ?? {};
    let authorized = false;
    try {
      authorized = (await this.security.authorizeRead?.({ context, tenantCode, table, tableId })) === true;
    } catch {
      this.notFound();
    }
    if (!authorized) this.notFound();

    const requestedMax = Number.isFinite(this.security.maxPageSize) ? Math.trunc(this.security.maxPageSize!) : DEFAULT_MAX_PAGE_SIZE;
    const configuredMax = Math.min(Math.max(1, requestedMax), ABSOLUTE_MAX_PAGE_SIZE);
    const pageSize = Number.isFinite(query.pageSize) ? Math.min(Math.max(1, Math.trunc(query.pageSize!)), configuredMax) : configuredMax;
    const requestedPage = Number.isFinite(query.pageNumber) ? Math.max(0, Math.trunc(query.pageNumber!)) : 0;
    const pageNumber = Math.min(requestedPage, Math.floor(ABSOLUTE_MAX_OFFSET / pageSize));
    return this.repository.findAndCount({
      where: { tenantCode, table, tableId },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: pageNumber * pageSize,
      take: pageSize,
    });
  }

  private currentTenant(): string | undefined {
    const value = this.context?.tenant ?? this.context?.getCustom<string>('tenantCode');
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private requireTenant(): string {
    const tenantCode = this.currentTenant();
    if (!tenantCode) throw new MissingActionHistoryTenantError();
    return tenantCode;
  }

  private resolveHistoryTenant(entry: HistoryEntry): string {
    const scope = entry.resourceScope;
    if (!scope || !Object.keys(scope).length) return this.requireTenant();
    const defaultTenant = this.normalizeTenant(scope.tenantCode);
    const resolved = this.normalizeTenant(
      this.security.resolveResourceTenant?.({
        context: this.context?.store ?? {},
        table: entry.table,
        tableId: entry.tableId,
        resourceScope: scope,
        fromData: entry.fromData,
        toData: entry.toData,
      }) ?? defaultTenant,
    );
    if (defaultTenant && resolved && defaultTenant !== resolved) throw new MissingActionHistoryResourceTenantError();
    if (!resolved) throw new MissingActionHistoryResourceTenantError();
    return resolved;
  }

  private normalizeTenant(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private notFound(): never {
    throw new NotFoundException(apiError('core.history.not-found', 'History not found'));
  }

  private sanitizeSnapshot(value: unknown, context: RequestContext): unknown {
    if (value === undefined) return undefined;
    const candidate = this.security.redactSnapshot ? this.security.redactSnapshot(value, context) : value;
    const configured = new Set((this.security.redactFields ?? []).map((field) => field.toLowerCase()));
    const seen = new WeakSet<object>();
    let nodes = 0;
    let utf8Bytes = 0;
    const consume = (value: unknown, path: string, depth: number): void => {
      nodes += 1;
      if (typeof value === 'string') utf8Bytes += Buffer.byteLength(value, 'utf8');
      utf8Bytes += Buffer.byteLength(path, 'utf8');
      if (depth > MAX_SNAPSHOT_DEPTH || nodes > MAX_SNAPSHOT_NODES || utf8Bytes > MAX_SNAPSHOT_UTF8_BYTES) {
        throw new ActionHistorySnapshotLimitError();
      }
    };
    const walk = (current: unknown, path: string, depth: number): unknown => {
      consume(current, path, depth);
      if (current === null || typeof current !== 'object') return current;
      if (current instanceof Date) return Date.prototype.toISOString.call(current);
      if (seen.has(current)) return REDACTED;
      seen.add(current);
      if (Array.isArray(current)) {
        const output = new Array<unknown>(current.length);
        for (let index = 0; index < current.length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
          if (!descriptor) continue;
          if (!('value' in descriptor)) throw new ActionHistoryUnsafeSnapshotError();
          output[index] = walk(descriptor.value, path ? `${path}.${index}` : String(index), depth + 1);
        }
        for (const key of Reflect.ownKeys(current)) {
          if (key === 'length') continue;
          if (typeof key === 'string') {
            const index = Number(key);
            if (Number.isSafeInteger(index) && index >= 0 && index < current.length && String(index) === key) continue;
          }
          const descriptor = Object.getOwnPropertyDescriptor(current, key);
          if (descriptor?.enumerable) throw new ActionHistoryUnsafeSnapshotError();
        }
        return output;
      }

      const output = Object.create(null) as Record<string, unknown>;
      for (const key of Reflect.ownKeys(current)) {
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (!descriptor?.enumerable) continue;
        if (typeof key !== 'string' || UNSAFE_SNAPSHOT_KEYS.has(key) || !('value' in descriptor)) {
          throw new ActionHistoryUnsafeSnapshotError();
        }
        const child = descriptor.value;
        const childPath = path ? `${path}.${key}` : key;
        let sanitized: unknown;
        if (isSensitiveField(key) || configured.has(key.toLowerCase()) || configured.has(childPath.toLowerCase())) {
          // Count the redacted node and key path without reading/counting the secret value itself.
          consume(undefined, childPath, depth + 1);
          sanitized = REDACTED;
        } else {
          sanitized = walk(child, childPath, depth + 1);
        }
        Object.defineProperty(output, key, { value: sanitized, enumerable: true, configurable: true, writable: true });
      }
      return output;
    };

    return walk(candidate, '', 0);
  }

  private mapDTO<T>(entity: ActionHistory): ActionHistoryDTO<T> {
    const { id, tenantCode, table, tableId, userId, username, fullName, type, fromData, toData, note, createdAt } = entity;
    return {
      id,
      tenantCode,
      table,
      tableId,
      userId: userId ?? undefined,
      username: username ?? undefined,
      fullName: fullName ?? undefined,
      type,
      fromData: fromData as T,
      toData: toData as T,
      note: note ?? undefined,
      createdAt: createdAt instanceof Date ? createdAt.toISOString() : createdAt,
    };
  }
}
