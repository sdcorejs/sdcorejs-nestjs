import { BadRequestException, NotFoundException, PreconditionFailedException } from '@nestjs/common';
import {
  Brackets,
  type DataSource,
  type DeepPartial,
  type EntityMetadata,
  type EntityTarget,
  type FindOptionsOrder,
  type FindOptionsSelect,
  type FindOptionsWhere,
  In,
  IsNull,
  type ObjectLiteral,
  type QueryDeepPartialEntity,
  type QueryRunner,
  type Repository,
  type SelectQueryBuilder,
} from 'typeorm';
import type { Filter, Order, PagingReq, PagingRes } from '@sdcorejs/utils/models';
import { ValidationUtilities } from '@sdcorejs/utils/fns';
import type { ContextService } from '../context/context.service';
import type { RequestContext } from '../context/types';
import type { IAuditStrategy } from '../audit/strategy.interface';
import { TENANCY_OPERATIONS, type ITenancyStrategy, type TenancyBypassGrant, type TenancyOperation } from '../tenancy/strategy.interface';
import {
  applyScopeToEntity,
  buildScopeFilters,
  buildScopeWhere,
  getScopedColumnMetadata,
  resolveScopePredicates,
} from '../tenancy/tenancy.helpers';
import type { ScopedColumnMetadata } from './decorators/scoped.decorator';
import {
  InvalidTenancyScopeError,
  MissingTenancyContextError,
  MissingTenancyScopeError,
  TenancyScopeMutationError,
  UnauthorizedTenancyBypassError,
} from '../tenancy/errors';
import { getTenancy } from '../tenancy/tenancy.registry';
import { isAuditEnabled } from './mixins/with-audit';
import type { ClassRef } from './types/class-ref.types';
import { getHistoryRecorder, type HistoryActionType, type IHistoryRecorder, MissingHistoryResourceScopeError } from './history';
import { getSearchableConfig } from './decorators/searchable-fields.decorator';
import { apiError } from './types/api-response.types';
import type { BaseRepositoryArgs } from './types/repository-args.types';
import { applyFilterToQuery, prepareFilter, prepareSorts, resolveColumnName, resolveSortColumn } from './utils/filter-query-builder';

import type { RepositoryId, VersionedUpdateOptions } from './base-repository.interface';
import { assertMutationRunner, isActiveRunner, runInTransaction } from './transaction';
export { InactiveMutationTransactionError, runInTransaction } from './transaction';

const { isUuid } = ValidationUtilities;

export interface BaseRepositoryOptions {
  /** UUID by default. Integer IDs are positive int4 values, including canonical decimal route parameters. */
  idType?: 'uuid' | 'integer';
  /** Record each mutation in its transaction. Use 'required' to reject writes when the recorder is absent. */
  logHistory?: boolean | 'required';
  tenancyStrategy?: ITenancyStrategy;
  auditStrategy?: IAuditStrategy;
  contextService?: ContextService;
  /** Recorder to use when `logHistory` is set. Defaults to the globally-registered recorder. */
  historyRecorder?: IHistoryRecorder;
}

function isIntegerId(value: unknown): boolean {
  return (
    (typeof value === 'number' || (typeof value === 'string' && /^[1-9][0-9]{0,9}$/.test(value))) &&
    Number.isInteger(Number(value)) &&
    Number(value) > 0 &&
    Number(value) <= 2147483647
  );
}

/**
 * Reusable base class for entity repositories. Provides paging / filtering / sorting /
 * search / CUD with parameter sanitization and SQL-injection-safe column resolution.
 *
 * Scoped entities fail closed unless a tenancy strategy supplies every required scope value.
 * Entities without `@Scoped()` columns keep the ordinary TypeORM behaviour.
 */
export abstract class BaseRepository<T extends ObjectLiteral> {
  constructor(
    protected readonly _target: EntityTarget<T>,
    protected readonly datasource: DataSource,
    protected readonly options?: BaseRepositoryOptions,
  ) {}

  private normalizeId(value: RepositoryId): RepositoryId {
    if (this.options?.idType === 'integer') {
      if (isIntegerId(value)) return Number(value);
    } else if (typeof value === 'string' && value) {
      return value;
    }
    throw new BadRequestException(apiError('core.repository.invalid-id', 'Invalid identifier'));
  }

  private validateId(id: RepositoryId): RepositoryId {
    if (this.options?.idType !== 'integer' && (typeof id !== 'string' || !isUuid(id))) {
      throw new BadRequestException(apiError('core.repository.invalid-uuid', 'Invalid UUID', { id }));
    }
    return this.normalizeId(id);
  }

  // A scalar integer ID must identify exactly one row under the active scope.
  private assertIntegerScope(scope: Record<string, unknown> | undefined): void {
    if (this.options?.idType !== 'integer') return;
    const keys = this.datasource.getMetadata(this._target).primaryColumns;
    const id = keys.find((key) => key.propertyName === 'id');
    if (!id || id.embeddedMetadata || (id.type !== Number && id.type !== 'integer' && id.type !== 'int' && id.type !== 'int4')) {
      throw new Error('Integer ID mode requires a top-level integer primary column named id');
    }
    if (this.scopedColumns(this._target).some((column) => column.propertyName === 'id')) {
      throw new InvalidTenancyScopeError('id', 'The requested identifier must be independent of the scope');
    }
    for (const { propertyName } of keys) {
      if (propertyName === 'id') continue;
      const field = this.scopedColumns(this._target).find((c) => c.propertyName === propertyName);
      const value = scope?.[propertyName];
      if (!field?.required || value == null || Array.isArray(value)) {
        throw new InvalidTenancyScopeError(propertyName, 'Each additional primary key requires one scalar scope');
      }
    }
  }

  // --- Public accessors -----------------------------------------------------

  /**
   * UNSAFE: creates a raw TypeORM query runner whose manager bypasses all tenancy enforcement.
   * Prefer passing an application-owned transaction into the scoped repository methods.
   */
  unsafeCreateQueryRunner(): QueryRunner {
    return this.datasource.createQueryRunner();
  }

  /** UNSAFE: raw TypeORM access bypasses tenancy, mutation guards, and affected-row checks. */
  get unsafeRepository(): Repository<T> {
    return this.rawRepository();
  }

  get target(): EntityTarget<T> {
    return this._target;
  }

  /** UNSAFE: raw TypeORM access bypasses tenancy, mutation guards, and affected-row checks. */
  unsafeGetRepository(qr?: QueryRunner): Repository<T> {
    return this.rawRepository(qr);
  }

  private rawRepository(qr?: QueryRunner): Repository<T> {
    return qr ? qr.manager.getRepository(this._target) : this.datasource.getRepository(this._target);
  }

  /** Read runners are application-owned active transactions; Core never manages their lifecycle. */
  private assertReadQueryRunner(qr?: QueryRunner): void {
    if (qr === undefined) return;
    if (!isActiveRunner(this.datasource, qr)) {
      throw new BadRequestException(
        apiError(
          'core.repository.invalid-query-runner',
          'A read QueryRunner must belong to this DataSource and have an active transaction',
        ),
      );
    }
  }

  // --- Tenancy + audit integration hooks -----------------------------------

  /** Effective tenancy strategy: per-repo option overrides the global registry. */
  private get tenancyStrategy(): ITenancyStrategy | undefined {
    return this.options?.tenancyStrategy ?? getTenancy()?.strategy;
  }

  protected get ctx(): RequestContext {
    const contextService = this.options?.contextService ?? getTenancy()?.contextService;
    return contextService?.store ?? {};
  }

  private targetName(target: EntityTarget<ObjectLiteral>): string {
    return typeof target === 'function' ? target.name : String(target);
  }

  /** Stable datasource-qualified identifier used by privileged grants and history resource keys. */
  private targetIdentifier(target: EntityTarget<ObjectLiteral>): string {
    try {
      const tablePath = this.datasource.getMetadata(target).tablePath?.trim();
      if (tablePath) return tablePath;
    } catch {
      // A bypass must never fall back to a possibly-colliding constructor name.
    }
    throw new UnauthorizedTenancyBypassError('The tenancy bypass target could not be resolved to EntityMetadata.tablePath');
  }

  private scopedColumns(target: EntityTarget<ObjectLiteral>): readonly ScopedColumnMetadata[] {
    return typeof target === 'function' ? getScopedColumnMetadata(target as ClassRef) : [];
  }

  private assertBypassGrant(grant: unknown, target: EntityTarget<ObjectLiteral>, operation: TenancyOperation): void {
    const partial = grant as Partial<TenancyBypassGrant> | null;
    if (
      typeof grant !== 'object' ||
      grant === null ||
      partial?.authorized !== true ||
      typeof partial.actorId !== 'string' ||
      !partial.actorId.trim() ||
      typeof partial.reason !== 'string' ||
      !partial.reason.trim() ||
      !Array.isArray(partial.allowedTargets) ||
      !partial.allowedTargets.length ||
      partial.allowedTargets.some((item) => typeof item !== 'string' || !item.trim()) ||
      !Array.isArray(partial.allowedOperations) ||
      !partial.allowedOperations.length ||
      partial.allowedOperations.some((item) => !TENANCY_OPERATIONS.includes(item as TenancyOperation)) ||
      typeof partial.audit !== 'function'
    ) {
      throw new UnauthorizedTenancyBypassError();
    }
    const validGrant = grant as TenancyBypassGrant;
    const targetName = this.targetIdentifier(target);
    if (
      (!validGrant.allowedTargets.includes('*') && !validGrant.allowedTargets.includes(targetName)) ||
      !validGrant.allowedOperations.includes(operation)
    ) {
      throw new UnauthorizedTenancyBypassError('The tenancy bypass grant does not authorize this target and operation');
    }
    const auditResult = (validGrant.audit as (event: Parameters<TenancyBypassGrant['audit']>[0]) => unknown)({
      actorId: validGrant.actorId,
      reason: validGrant.reason,
      target: targetName,
      operation,
      occurredAt: new Date(),
    });
    if (auditResult !== undefined) {
      // Query construction is synchronous, so an async/thenable audit cannot be guaranteed to
      // finish before bypass is consumed. Observe rejections and fail closed before issuing SQL.
      if (
        typeof auditResult === 'object' &&
        auditResult !== null &&
        'then' in auditResult &&
        typeof (auditResult as { then?: unknown }).then === 'function'
      ) {
        void Promise.resolve(auditResult).catch(() => undefined);
      }
      throw new UnauthorizedTenancyBypassError('The tenancy bypass audit callback must complete synchronously');
    }
  }

  /** Returns true only for a structured grant whose mandatory audit callback succeeds. */
  private shouldBypass(target: EntityTarget<ObjectLiteral>, operation: TenancyOperation): boolean {
    const columns = this.scopedColumns(target);
    if (!columns.length) return false;
    const strategy = this.tenancyStrategy;
    if (!strategy) throw new MissingTenancyContextError(this.targetName(target));
    const ctx = this.ctx;
    const grant = strategy.getBypassGrant?.(ctx);
    if (grant !== undefined) {
      this.assertBypassGrant(grant, target, operation);
      return true;
    }
    if (strategy.shouldBypass(ctx)) throw new UnauthorizedTenancyBypassError();
    return false;
  }

  private currentScope(target: EntityTarget<ObjectLiteral>, operation: TenancyOperation): Record<string, unknown> | undefined {
    const columns = this.scopedColumns(target);
    if (!columns.length) return undefined;
    const strategy = this.tenancyStrategy;
    if (!strategy) throw new MissingTenancyContextError(this.targetName(target));
    if (this.shouldBypass(target, operation)) return undefined;
    const scope = strategy.getCurrentScope(this.ctx) as unknown;
    if (scope === undefined || scope === null) {
      throw new MissingTenancyScopeError(columns.filter((column) => column.required).map((column) => column.propertyName));
    }
    if (typeof scope !== 'object' || Array.isArray(scope)) {
      throw new InvalidTenancyScopeError('*', 'strategy must return an object keyed by scoped property name');
    }
    return scope as Record<string, unknown>;
  }

  /** Sanitize input filters + inject tenancy scope filters when strategy is active. */
  protected addonFilter(filters: Filter<T>[] | undefined): Filter<T>[] {
    const cleaned = prepareFilter(filters);
    const columns = this.scopedColumns(this._target);
    const scope = this.currentScope(this._target, 'read');
    this.assertIntegerScope(scope);
    if (!scope) return cleaned;
    return [...cleaned, ...buildScopeFilters<T>(scope, columns)];
  }

  /** Build a `findOne` where-fragment that scopes by tenancy, or `{}` when tenancy is inactive. */
  protected scopeWhere(operation: TenancyOperation = 'read'): Record<string, unknown> {
    return this.scopeWhereFor(this._target, operation);
  }

  private scopeWhereFor(target: EntityTarget<ObjectLiteral>, operation: TenancyOperation): Record<string, unknown> {
    const columns = this.scopedColumns(target);
    const scope = this.currentScope(target, operation);
    if (target === this._target) this.assertIntegerScope(scope);
    return scope ? buildScopeWhere(scope, columns) : {};
  }

  /** Auto-fill tenancy columns from current scope unless strategy says bypass. */
  protected fillTenancy(entity: DeepPartial<T>, operation: 'create' | 'import' = 'create'): void {
    const columns = this.scopedColumns(this._target);
    const scope = this.currentScope(this._target, operation);
    this.assertIntegerScope(scope);
    if (!scope) return;
    applyScopeToEntity(entity as Record<string, unknown>, scope, columns);
  }

  /** Normalize legacy strategy output on plain TypeORM patches, where entity setters do not run. */
  private canonicalAuditFields(entity: DeepPartial<T>): void {
    const data = entity as Record<string, unknown>;
    for (const [legacy, current] of [
      ['modifiedBy', 'updatedBy'],
      ['creator', 'createdBySnapshot'],
      ['modifier', 'updatedBySnapshot'],
    ]) {
      if (!Object.hasOwn(data, legacy)) continue;
      if (!Object.hasOwn(data, current)) data[current] = data[legacy];
      delete data[legacy];
    }
  }

  /** Fire `IAuditStrategy.onCreate` for `WithAudit` entities when strategy is active. */
  protected fillAuditOnCreate(entity: DeepPartial<T>): void {
    if (!isAuditEnabled(this._target as ClassRef)) return;
    this.canonicalAuditFields(entity);
    this.options?.auditStrategy?.onCreate(entity, this.ctx);
    this.canonicalAuditFields(entity);
  }

  /** Fire `IAuditStrategy.onUpdate` for `WithAudit` entities when strategy is active. */
  protected fillAuditOnUpdate(entity: DeepPartial<T>): void {
    if (!isAuditEnabled(this._target as ClassRef)) return;
    this.canonicalAuditFields(entity);
    this.options?.auditStrategy?.onUpdate(entity, this.ctx);
    this.canonicalAuditFields(entity);
  }

  // --- Internal helpers -----------------------------------------------------

  /** Max rows a single `paging` page may return — hard cap on the public paging path. */
  static readonly MAX_PAGE_SIZE = 200;

  private preparePagingReq(req: PagingReq<T>): Required<PagingReq<T>> {
    return {
      pageNumber: Math.max(req.pageNumber ?? 0, 0),
      // 0-based pages (system default page 0). pageSize is capped at MAX_PAGE_SIZE; a missing or
      // non-positive value falls back to 10 — `paging` never returns the whole table. Unbounded
      // reads go through `all()`, which bypasses this via `createBaseQueryBuilder(.., paginate=false)`.
      pageSize: req.pageSize && req.pageSize > 0 ? Math.min(req.pageSize, BaseRepository.MAX_PAGE_SIZE) : 10,
      orders: prepareSorts(req.orders ?? []) as Order<T>[],
      filters: this.addonFilter(req.filters) as Filter<T>[],
      fields: (req.fields ?? []) as never,
    };
  }

  private relationMetadata(root: EntityMetadata, path: string): EntityMetadata {
    let current = root;
    for (const property of path.split('.')) {
      const relation = current.findRelationWithPropertyPath(property);
      if (!relation) {
        throw new BadRequestException(apiError('core.repository.relation-not-found', 'Relation not found', { relation: path }));
      }
      current = relation.inverseEntityMetadata;
    }
    return current;
  }

  private relationScope(
    metadata: EntityMetadata,
    alias: string,
    parameterPrefix: string,
  ): { condition?: string; parameters?: ObjectLiteral } {
    const target = metadata.target as EntityTarget<ObjectLiteral>;
    const columns = this.scopedColumns(target);
    if (!columns.length) return {};
    const scope = this.currentScope(target, 'read');
    if (!scope) return {};

    const conditions: string[] = [];
    const parameters: ObjectLiteral = {};
    for (const [index, predicate] of resolveScopePredicates(scope, columns).entries()) {
      const column = metadata.findColumnWithPropertyName(predicate.propertyName);
      if (!column) {
        throw new BadRequestException(
          apiError('core.repository.column-not-found', 'Scoped column not found in entity', { field: predicate.propertyName }),
        );
      }
      if (predicate.operator === 'IN' && predicate.values.length === 0) return { condition: '1 = 0' };
      const parameter = `${parameterPrefix}_${index}`;
      const columnSql = `${this.datasource.driver.escape(alias)}.${this.datasource.driver.escape(column.databaseName)}`;
      if (predicate.operator === 'IN') {
        conditions.push(`${columnSql} IN (:...${parameter})`);
        parameters[parameter] = [...predicate.values];
      } else {
        conditions.push(`${columnSql} = :${parameter}`);
        parameters[parameter] = predicate.values[0];
      }
    }
    return conditions.length ? { condition: conditions.join(' AND '), parameters } : {};
  }

  private createBaseQueryBuilder(
    req: Required<PagingReq<T>>,
    args?: BaseRepositoryArgs<T>,
    paginate = true,
    qr?: QueryRunner,
  ): SelectQueryBuilder<T> {
    const { pageNumber, pageSize, orders, filters } = req;
    const alias = 'e';
    const repository = this.rawRepository(qr);
    const meta = repository.metadata;
    const query = repository.createQueryBuilder(alias);

    if (args?.withDeleted) query.withDeleted();

    // Pre-process relations: auto-add parents (input 'a.b' → join 'a' then 'a.b')
    const relationSet = new Set<string>();
    for (const r of args?.relations ?? []) {
      let path = '';
      for (const part of r.split('.')) {
        path = path ? `${path}.${part}` : part;
        relationSet.add(path);
      }
    }
    for (const relation of [...relationSet].sort()) {
      const currentAlias = relation.replace(/\./g, '_');
      const relationMeta = this.relationMetadata(meta, relation);
      const scope = this.relationScope(relationMeta, currentAlias, `relation_scope_${relationSet.size}_${currentAlias}`);
      if (!relation.includes('.')) {
        query.leftJoinAndSelect(`${alias}.${relation}`, currentAlias, scope.condition, scope.parameters);
        continue;
      }
      const lastDot = relation.lastIndexOf('.');
      const prop = relation.substring(lastDot + 1);
      const parentAlias = relation.substring(0, lastDot).replace(/\./g, '_');
      query.leftJoinAndSelect(`${parentAlias}.${prop}`, currentAlias, scope.condition, scope.parameters);
    }

    for (const item of args?.andWheres ?? []) {
      if (item.where) query.andWhere(item.where, item.parameters);
    }

    if (filters?.length) {
      const filterReferenceTime = new Date();
      query.andWhere(
        new Brackets((qb) => {
          filters.forEach((f, i) => applyFilterToQuery(qb, f, i, alias, meta, filterReferenceTime));
        }),
      );
    }

    if (orders?.length) {
      orders.forEach((o, i) => {
        const col = resolveSortColumn(o.field as string, alias, meta);
        if (i === 0) {
          query.orderBy(col, o.direction, o.direction === 'ASC' ? 'NULLS FIRST' : 'NULLS LAST');
        } else {
          query.addOrderBy(col, o.direction, o.direction === 'ASC' ? 'NULLS FIRST' : 'NULLS LAST');
        }
      });
    }

    if (paginate && pageSize > 0) query.skip(pageNumber * pageSize).take(pageSize);

    return query;
  }

  // --- READ -----------------------------------------------------------------

  paging = async (req: PagingReq<T>, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<PagingRes<T>> => {
    this.assertReadQueryRunner(qr);
    const q = this.createBaseQueryBuilder(this.preparePagingReq(req), args, true, qr);
    const [items, total] = await q.getManyAndCount();
    return { items, total };
  };

  pagingDeleted = async (req: PagingReq<T>, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<PagingRes<T>> => {
    return this.paging(req, { ...args, withDeleted: true }, qr);
  };

  all = async (filters?: Filter<T>[], args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<T[]> => {
    this.assertReadQueryRunner(qr);
    // Unbounded fetch — bypass the paging cap (paginate=false → no LIMIT/OFFSET).
    const q = this.createBaseQueryBuilder(this.preparePagingReq({ pageNumber: 0, filters }), args, false, qr);
    return q.getMany();
  };

  search = async (keyword: string, filters?: Filter<T>[], qr?: QueryRunner): Promise<T[]> => {
    this.assertReadQueryRunner(qr);
    const term = keyword?.trim();
    const repo = this.rawRepository(qr);
    const meta = repo.metadata;

    // Exact ID lookup uses the same scoped predicate as other reads.
    if (term && (this.options?.idType === 'integer' ? isIntegerId(term) : isUuid(term))) {
      const query = repo.createQueryBuilder('e').where('e.id = :id', { id: this.normalizeId(term) });
      const scopeFilters = this.addonFilter([]); // [] of user filters → just the injected tenancy scope
      if (scopeFilters.length) {
        const filterReferenceTime = new Date();
        query.andWhere(new Brackets((qb) => scopeFilters.forEach((f, i) => applyFilterToQuery(qb, f, i, 'e', meta, filterReferenceTime))));
      }
      return query.take(1).getMany();
    }

    const config = getSearchableConfig(this._target as never);
    if (!config) return [];

    const finalFilters = this.addonFilter(filters) ?? [];
    const query = repo.createQueryBuilder('e');

    if (finalFilters.length) {
      const filterReferenceTime = new Date();
      query.andWhere(
        new Brackets((qb) => {
          finalFilters.forEach((f, i) => applyFilterToQuery(qb, f, i, 'e', meta, filterReferenceTime));
        }),
      );
    }

    if (term) {
      const hasCol = (p: string) => !!meta.findColumnWithPropertyName(p);
      const activeCol = config.activeColumn && hasCol(config.activeColumn) ? config.activeColumn : undefined;

      query.andWhere(
        new Brackets((qb) => {
          for (const f of config.exact ?? []) {
            if (hasCol(f)) qb.orWhere(`${resolveColumnName(f, 'e', meta)} = :term`, { term });
          }
          for (const f of config.contain ?? []) {
            if (!hasCol(f)) continue;
            const searchColumn = resolveColumnName(f, 'e', meta);
            if (activeCol) {
              const activeColumn = resolveColumnName(activeCol, 'e', meta);
              qb.orWhere(
                new Brackets((sub) => {
                  sub
                    .where(`LOWER(UNACCENT(${searchColumn}::text)) LIKE LOWER(UNACCENT(:likeTerm))`, { likeTerm: `%${term}%` })
                    .andWhere(`${activeColumn} = :isActive`, { isActive: true });
                }),
              );
            } else {
              qb.orWhere(`LOWER(UNACCENT(${searchColumn}::text)) LIKE LOWER(UNACCENT(:likeTerm))`, { likeTerm: `%${term}%` });
            }
          }
        }),
      );
    }

    return query.take(20).getMany();
  };

  detail = async (id: RepositoryId, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<T | null> => {
    this.assertReadQueryRunner(qr);
    const key = this.validateId(id);
    const req = this.preparePagingReq({
      pageNumber: 0,
      pageSize: 1,
      filters: [{ field: 'id', operator: 'EQUAL', data: key } as Filter<T>],
    });
    return this.createBaseQueryBuilder(req, args, true, qr).getOne();
  };

  /** Scoped batch lookup used by services before applying DTO-level mutation policy. */
  findByIds = async (ids: RepositoryId[], args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<T[]> => {
    this.assertReadQueryRunner(qr);
    const uniqueIds = this.parseIds(ids);
    if (!uniqueIds.length) return [];
    return this.all([{ field: 'id', operator: 'IN', data: uniqueIds } as Filter<T>], args, qr);
  };

  /** Use one read scope and a stable lock order for strict policy checks. */
  async withLockedIds<R>(ids: RepositoryId[], work: (rows: T[], runner: QueryRunner) => Promise<R>, qr?: QueryRunner): Promise<R> {
    assertMutationRunner(this.datasource, qr);
    const keys = this.parseIds(ids);
    return runInTransaction(
      this.datasource,
      async (runner) => {
        if (!keys.length) return work([], runner);
        const rows = await this.rawRepository(runner)
          .createQueryBuilder('e')
          .withDeleted()
          .where(this.mutationWhere(keys, 'read'))
          .orderBy('e.id', 'ASC')
          .setLock('pessimistic_write')
          .getMany();
        return work(rows, runner);
      },
      qr,
    );
  }

  // --- CUD ------------------------------------------------------------------

  /** Resolve the effective history recorder (explicit option wins over the global one). */
  private get historyRecorder(): IHistoryRecorder | undefined {
    if (!this.options?.logHistory) return undefined;
    const recorder = this.options.historyRecorder ?? getHistoryRecorder();
    if (!recorder && (this.options.logHistory === 'required' || this.options.idType === 'integer'))
      throw new Error('A historyRecorder is required for this resource');
    return recorder;
  }

  /** Emit one history entry when `logHistory` is enabled and a recorder is available. */
  private async recordHistory(
    type: HistoryActionType,
    tableId: string,
    fromData: unknown,
    toData: unknown,
    qr?: QueryRunner,
    resourceScope?: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    const recorder = this.historyRecorder;
    if (!recorder || !tableId) return;
    if (this.scopedColumns(this._target).length && !resourceScope) throw new MissingHistoryResourceScopeError();
    await recorder.record({
      table: this.rawRepository(qr).metadata.tablePath,
      tableId,
      type,
      fromData,
      toData,
      ...(resourceScope ? { resourceScope } : {}),
      queryRunner: qr,
    });
  }

  /** Explicitly selects even `select:false` scope columns from already-authorized persisted rows. */
  private async historyResourceScopes(
    repo: Repository<T>,
    where: FindOptionsWhere<T>,
  ): Promise<Map<string, Readonly<Record<string, unknown>>>> {
    const columns = this.scopedColumns(this._target);
    if (!columns.length) return new Map();
    const select = { id: true } as unknown as FindOptionsSelect<T>;
    for (const column of columns) (select as Record<string, boolean>)[column.propertyName] = true;
    const rows = await repo.find({ where, withDeleted: true, select });
    const scopes = new Map<string, Readonly<Record<string, unknown>>>();
    for (const row of rows) {
      const record = row as Record<string, unknown>;
      const id = this.options?.idType === 'integer' && isIntegerId(record.id) ? String(record.id) : record.id;
      if (typeof id !== 'string' || !id) throw new MissingHistoryResourceScopeError();
      const scope: Record<string, unknown> = {};
      for (const column of columns) {
        if (!Object.prototype.hasOwnProperty.call(record, column.propertyName) || record[column.propertyName] === undefined) {
          throw new MissingHistoryResourceScopeError();
        }
        scope[column.propertyName] = record[column.propertyName];
      }
      scopes.set(id, Object.freeze(scope));
    }
    return scopes;
  }

  private mutationNotFound(): NotFoundException {
    return new NotFoundException(apiError('core.repository.not-found', 'Resource not found'));
  }

  private mutationWhere(ids: RepositoryId[], operation: TenancyOperation): FindOptionsWhere<T> {
    const id = ids.length === 1 ? ids[0] : In(ids);
    const scope = this.scopeWhere(operation);
    if (Object.hasOwn(scope, 'id')) throw new InvalidTenancyScopeError('id', 'Scope cannot replace an explicit identifier');
    return { id, ...scope } as unknown as FindOptionsWhere<T>;
  }

  private assertAffected(affected: number | null | undefined, expected: number): void {
    if (affected !== expected) throw this.mutationNotFound();
  }

  private withMutationRunner<R>(provided: QueryRunner | undefined, work: (runner: QueryRunner) => Promise<R>): Promise<R> {
    // Check before the first statement, including caller-owned transactions.
    if (this.options?.logHistory) void this.historyRecorder;
    return runInTransaction(this.datasource, work, provided);
  }

  private prepareCreate(entity: DeepPartial<T>, operation: 'create' | 'import'): void {
    const record = entity as Record<string, unknown>;
    if (this.options?.idType === 'integer' && record.id !== undefined) record.id = this.normalizeId(record.id as RepositoryId);
    this.fillAuditOnCreate(entity);
    this.fillTenancy(entity, operation);
  }

  create = async (entity: DeepPartial<T>, qr?: QueryRunner): Promise<T> => {
    assertMutationRunner(this.datasource, qr);
    this.prepareCreate(entity, 'create');
    return this.withMutationRunner(qr, async (runner) => {
      const repo = this.rawRepository(runner);
      const e = repo.create(entity);
      // An explicit integer key must not turn create into an update of an existing row.
      let saved: T;
      if (this.options?.idType === 'integer') {
        const result = await repo.insert(e as QueryDeepPartialEntity<T>);
        const key = result.identifiers[0];
        if (!key || repo.metadata.primaryColumns.some((column) => key[column.propertyName] == null)) throw this.mutationNotFound();
        saved = await repo.findOneByOrFail(key as FindOptionsWhere<T>);
      } else {
        saved = await repo.save(e);
      }
      const id = String(saved.id ?? '');
      const criteria = this.options?.idType === 'integer' ? repo.metadata.getEntityIdMap(saved) : { id };
      if (!criteria) throw this.mutationNotFound();
      const scopes = this.historyRecorder
        ? await this.historyResourceScopes(repo, criteria as FindOptionsWhere<T>)
        : new Map<string, Readonly<Record<string, unknown>>>();
      await this.recordHistory('CREATE', id, null, saved, runner, scopes.get(id));
      return saved;
    });
  };

  update = async (entity: DeepPartial<T>, qr?: QueryRunner): Promise<T> => {
    assertMutationRunner(this.datasource, qr);
    const { id, ...patch } = entity as Record<string, unknown>;
    if (!id && this.options?.idType !== 'integer')
      throw new BadRequestException(apiError('core.repository.invalid-uuid', 'An id is required for update'));
    return this.updateRow(this.normalizeId(id as RepositoryId), patch, qr);
  };

  /** Atomic compare-and-increment. A failed predicate never discloses row existence outside the scope. */
  updateVersioned = async (id: RepositoryId, patch: DeepPartial<T>, options: VersionedUpdateOptions): Promise<T> => {
    const qr = options?.transaction;
    assertMutationRunner(this.datasource, qr);
    const expected = options?.expectedVersion;
    if (!Number.isInteger(expected) || expected < 0 || expected >= 2147483647) {
      throw new BadRequestException(apiError('core.repository.invalid-version', 'Invalid expected version'));
    }
    return this.updateRow(this.validateId(id), { ...patch }, qr, expected);
  };

  private async updateRow(id: RepositoryId, patch: Record<string, unknown>, qr?: QueryRunner, expected?: number): Promise<T> {
    this.fillAuditOnUpdate(patch as DeepPartial<T>);
    // Validate after the audit hook: neither caller input nor an audit strategy may move scope.
    for (const column of this.scopedColumns(this._target)) {
      if (Object.prototype.hasOwnProperty.call(patch, column.propertyName)) {
        throw new TenancyScopeMutationError(column.propertyName);
      }
    }

    return this.withMutationRunner(qr, async (runner) => {
      const repo = this.rawRepository(runner);
      const where = this.mutationWhere([id], 'update');
      let predicate = where;
      if (expected !== undefined) {
        const { versionColumn, deleteDateColumn, primaryColumns } = repo.metadata;
        if (!versionColumn || versionColumn.embeddedMetadata) throw new Error('updateVersioned requires a top-level @VersionColumn');
        const version = versionColumn.propertyName;
        const immutable = [version, ...primaryColumns.map((c) => c.propertyName)];
        if (deleteDateColumn) immutable.push(deleteDateColumn.propertyName);
        if (
          immutable.some((key) => Object.hasOwn(patch, key)) ||
          Object.hasOwn(where, version) ||
          (deleteDateColumn && Object.hasOwn(where, deleteDateColumn.propertyName))
        ) {
          throw new BadRequestException(apiError('core.repository.invalid-patch', 'Cannot patch a managed column'));
        }
        predicate = { ...where, [version]: expected, ...(deleteDateColumn ? { [deleteDateColumn.propertyName]: IsNull() } : {}) };
        patch[version] = expected + 1;
      }
      const oldData = this.historyRecorder
        ? await repo.findOne({ where: predicate, withDeleted: true, lock: { mode: 'pessimistic_write' } })
        : null;
      const scopes = this.historyRecorder
        ? await this.historyResourceScopes(repo, predicate)
        : new Map<string, Readonly<Record<string, unknown>>>();
      if (Object.keys(patch).length) {
        const result = await repo.update(predicate, patch as QueryDeepPartialEntity<T>);
        if (expected !== undefined && result.affected === 0) {
          throw new PreconditionFailedException(apiError('core.repository.version-conflict', 'Version precondition failed'));
        }
        this.assertAffected(result.affected, 1);
      }
      const saved = await repo.findOne({ where, withDeleted: true });
      if (!saved) throw this.mutationNotFound();
      await this.recordHistory('UPDATE', String(id), oldData, saved, runner, scopes.get(String(id)));
      return saved;
    });
  }

  delete = async (id: RepositoryId | RepositoryId[], qr?: QueryRunner): Promise<boolean> => {
    assertMutationRunner(this.datasource, qr);
    const ids = this.parseIds(id);
    if (!ids.length) return false;
    return this.withMutationRunner(qr, async (runner) => {
      const repo = this.rawRepository(runner);
      const where = this.mutationWhere(ids, 'delete');
      const olds = this.historyRecorder
        ? await repo.find({
            where,
            withDeleted: true,
            order: { id: 'ASC' } as unknown as FindOptionsOrder<T>,
            lock: { mode: 'pessimistic_write' },
          })
        : [];
      const scopes = this.historyRecorder
        ? await this.historyResourceScopes(repo, where)
        : new Map<string, Readonly<Record<string, unknown>>>();
      const matched = this.historyRecorder ? olds.length : await repo.count({ where, withDeleted: true });
      this.assertAffected(matched, ids.length);
      const result = await repo.delete(where);
      this.assertAffected(result.affected, ids.length);
      for (const old of olds) {
        const id = String(old.id ?? '');
        await this.recordHistory('DELETE', id, old, null, runner, scopes.get(id));
      }
      return true;
    });
  };

  softDelete = async (id: RepositoryId | RepositoryId[], qr?: QueryRunner): Promise<boolean> =>
    this.changeDeletedState('softDelete', id, qr);

  restore = async (id: RepositoryId | RepositoryId[], qr?: QueryRunner): Promise<boolean> => this.changeDeletedState('restore', id, qr);

  private async changeDeletedState(
    action: 'softDelete' | 'restore',
    id: RepositoryId | RepositoryId[],
    qr?: QueryRunner,
  ): Promise<boolean> {
    assertMutationRunner(this.datasource, qr);
    const ids = this.parseIds(id);
    if (!ids.length) return false;
    return this.withMutationRunner(qr, async (runner) => {
      const repo = this.rawRepository(runner);
      const where = this.mutationWhere(ids, action === 'softDelete' ? 'soft-delete' : 'restore');
      const before = this.historyRecorder
        ? await repo.createQueryBuilder('e').withDeleted().where(where).orderBy('e.id', 'ASC').setLock('pessimistic_write').getMany()
        : undefined;
      this.assertAffected(before ? before.length : await repo.count({ where, withDeleted: true }), ids.length);
      const result = await repo[action](where);
      this.assertAffected(result.affected, ids.length);
      if (before) {
        const after = await repo.find({ where, withDeleted: true });
        const changed = new Map(after.map((row) => [String(row.id), row]));
        const scopes = await this.historyResourceScopes(repo, where);
        for (const previous of before) {
          const key = String(previous.id);
          if (!changed.has(key)) throw this.mutationNotFound();
          await this.recordHistory(
            action === 'restore' ? 'RESTORE' : 'SOFT_DELETE',
            key,
            previous,
            changed.get(key),
            runner,
            scopes.get(key),
          );
        }
      }
      return true;
    });
  }

  import = async (entities: DeepPartial<T>[], qr?: QueryRunner): Promise<T[]> => {
    assertMutationRunner(this.datasource, qr);
    if (!entities?.length) return [];
    for (const e of entities) this.prepareCreate(e, 'import');

    return this.withMutationRunner(qr, async (runner) => {
      const chunkSize = 1000;
      const out: T[] = [];
      const repo = this.rawRepository(runner);

      for (let i = 0; i < entities.length; i += chunkSize) {
        const chunk = entities.slice(i, i + chunkSize);
        const result = await repo
          .createQueryBuilder()
          .insert()
          .into(this._target)
          .values(chunk as never)
          .updateEntity(false)
          .returning('*')
          .execute();
        const rows = result.raw as Record<string, unknown>[];
        if (!Array.isArray(rows) || rows.length !== chunk.length) throw this.mutationNotFound();
        for (const raw of rows) {
          // RETURNING * uses SQL names, including legacy audit columns. Hydrate once for callers and history.
          const saved = repo.create();
          for (const column of repo.metadata.columns) {
            if (column.isSelect && Object.hasOwn(raw, column.databaseName)) {
              column.setEntityValue(saved, this.datasource.driver.prepareHydratedValue(raw[column.databaseName], column));
            }
          }
          out.push(saved);
          if (this.historyRecorder) {
            const idColumn = repo.metadata.findColumnWithPropertyName('id');
            const id = idColumn && raw[idColumn.databaseName];
            if (id == null) throw this.mutationNotFound();
            const scope: Record<string, unknown> = {};
            for (const column of this.scopedColumns(this._target)) {
              const meta = repo.metadata.findColumnWithPropertyName(column.propertyName);
              if (!meta || raw[meta.databaseName] === undefined) throw new MissingHistoryResourceScopeError();
              scope[column.propertyName] = this.datasource.driver.prepareHydratedValue(raw[meta.databaseName], meta);
            }
            await this.recordHistory(
              'IMPORT',
              String(id),
              null,
              saved,
              runner,
              Object.keys(scope).length ? Object.freeze(scope) : undefined,
            );
          }
        }
      }
      return out;
    });
  };

  private parseIds(id: RepositoryId | RepositoryId[]): RepositoryId[] {
    const ids = Array.isArray(id)
      ? id
      : typeof id === 'number'
        ? [id]
        : id
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    return [...new Set(ids.filter((value) => value !== '').map((value) => this.normalizeId(value)))];
  }
}
