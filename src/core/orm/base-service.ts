import { BadRequestException, ForbiddenException, ConflictException, NotFoundException, PreconditionFailedException } from '@nestjs/common';
import { type ObjectLiteral, type QueryRunner } from 'typeorm';
import type { DeepPartial } from 'typeorm';
import type { Filter, PagingReq, PagingRes } from '@sdcorejs/utils/models';
import type { IBaseService } from './base-service.interface';
import type { BaseRepositoryArgs } from './types/repository-args.types';
import type { IBaseRepository, RepositoryId, VersionedUpdateOptions } from './base-repository.interface';
import type { Dto } from './types/dto.types';
import type { ClassRef } from './types/class-ref.types';
import { getSchema, getSchemaProps, type SchemaOptions, type SchemaPropOptions } from './decorators/schema.decorator';
import { apiError } from './types/api-response.types';

export interface BaseServiceOptions {
  /** 'filter' retains 1.3 behavior. 'strict' rejects the entire batch before writing if any DTO denies the action. */
  mutationPolicy?: 'filter' | 'strict';
  /** Require an explicit canUpdate on a server-mapped, locked row. */
  requireCanUpdate?: boolean;
}

/**
 * Generic service layer over a `BaseRepository`. Maps entities to DTOs via the abstract
 * `mapDTO` and enforces `canDelete` / `canRestore` filtering on destructive operations.
 *
 * Controllers stay thin — services own the business logic and DTO contract.
 */
export abstract class BaseService<T extends ObjectLiteral, TDto extends Dto<string | number>> implements IBaseService<T, TDto> {
  constructor(
    protected readonly repository: IBaseRepository<T>,
    private readonly mutationOptions: BaseServiceOptions = {},
  ) {}

  abstract mapDTO(entity: T | undefined | null): TDto | undefined | null;

  // --- READ ----------------------------------------------------------------

  async paging(req: PagingReq<T>, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<PagingRes<TDto>> {
    const { items, total } = await this.repository.paging(req, args, qr);
    return { items: this.mapMany(items), total };
  }

  async pagingDeleted(req: PagingReq<T>, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<PagingRes<TDto>> {
    const { items, total } = await this.repository.pagingDeleted(req, args, qr);
    return { items: this.mapMany(items), total };
  }

  async all(filters?: Filter<T>[], args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<TDto[]> {
    return this.mapMany(await this.repository.all(filters, args, qr));
  }

  async search(keyword: string, filters?: Filter<T>[], qr?: QueryRunner): Promise<TDto[]> {
    return this.mapMany(await this.repository.search(keyword, filters, qr));
  }

  async detail(id: RepositoryId, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<TDto | null> {
    const e = await this.repository.detail(id, args, qr);
    return this.mapDTO(e) ?? null;
  }

  // --- CUD -----------------------------------------------------------------

  async create(entity: DeepPartial<T>, qr?: QueryRunner): Promise<T> {
    return this.repository.create(entity, qr);
  }

  async import(entities: DeepPartial<T>[], qr?: QueryRunner): Promise<T[]> {
    return this.repository.import(entities, qr);
  }

  async update(id: RepositoryId, entity: DeepPartial<T>, qr?: QueryRunner): Promise<T> {
    return this.authorizeUpdate(id, qr, false, (runner) => this.repository.update({ ...entity, id } as DeepPartial<T>, runner));
  }

  async updateVersioned(id: RepositoryId, patch: DeepPartial<T>, options: VersionedUpdateOptions): Promise<T> {
    if (!this.repository.updateVersioned) throw new Error('Repository does not implement updateVersioned');
    return this.authorizeUpdate(id, options?.transaction, true, (runner) =>
      this.repository.updateVersioned!(id, patch, runner ? { ...options, transaction: runner } : options),
    );
  }

  private async authorizeUpdate(
    id: RepositoryId,
    qr: QueryRunner | undefined,
    versioned: boolean,
    write: (runner?: QueryRunner) => Promise<T>,
  ): Promise<T> {
    if (!this.mutationOptions.requireCanUpdate) return write(qr);
    if (!this.repository.withLockedIds) throw new Error('requireCanUpdate requires a repository with withLockedIds');
    return this.repository.withLockedIds(
      [id],
      async (rows, runner) => {
        if (rows.length !== 1) {
          if (versioned) throw new PreconditionFailedException(apiError('core.repository.version-conflict', 'Version precondition failed'));
          throw new NotFoundException(apiError('core.repository.not-found', 'Resource not found'));
        }
        const mapped = this.mapDTO(rows[0]);
        if (mapped?.canUpdate !== true || String(mapped.id) !== String(id)) {
          throw new ForbiddenException(apiError('core.repository.mutation-denied', 'Mutation not permitted'));
        }
        return write(runner);
      },
      qr,
    );
  }

  async delete(id: RepositoryId, qr?: QueryRunner): Promise<TDto[]> {
    return this.mutate('delete', id, qr);
  }

  async softDelete(id: RepositoryId, qr?: QueryRunner): Promise<TDto[]> {
    return this.mutate('softDelete', id, qr);
  }

  async restore(id: RepositoryId, qr?: QueryRunner): Promise<TDto[]> {
    return this.mutate('restore', id, qr);
  }

  // --- SCHEMA INTROSPECTION ------------------------------------------------

  schema(): { schema: SchemaOptions; props: Record<string, SchemaPropOptions>; fields: string[] } {
    const target = this.repository.target as ClassRef;
    const schema = getSchema(target);
    const props = getSchemaProps(target);
    return { schema, props, fields: Object.keys(props) };
  }

  // --- HELPERS -------------------------------------------------------------

  private mapMany(entities: T[]): TDto[] {
    return entities.map((e) => this.mapDTO(e)).filter((d): d is TDto => !!d);
  }

  private async mutate(action: 'delete' | 'softDelete' | 'restore', id: RepositoryId, qr?: QueryRunner): Promise<TDto[]> {
    const strict = this.mutationOptions.mutationPolicy === 'strict';
    if (typeof id !== 'string' && typeof id !== 'number') {
      throw new BadRequestException(apiError('core.repository.invalid-id', 'Invalid identifier'));
    }
    const parts = String(id)
      .split(',')
      .map((s) => s.trim());
    if (strict && parts.includes('')) throw new BadRequestException(apiError('core.repository.invalid-id', 'Invalid identifier'));
    const ids = [...new Set(parts.filter(Boolean))];
    if (!ids.length) return [];
    if (strict && this.repository.withLockedIds) {
      return this.repository.withLockedIds(ids, (rows, runner) => this.applyMutation(action, ids, rows, strict, runner), qr);
    }
    const rows = await this.repository.findByIds(ids, { withDeleted: true }, qr);
    return this.applyMutation(action, ids, rows, strict, qr);
  }

  private async applyMutation(
    action: 'delete' | 'softDelete' | 'restore',
    ids: string[],
    entities: T[],
    strict: boolean,
    qr?: QueryRunner,
  ) {
    if (entities.length !== ids.length) throw new NotFoundException(apiError('core.repository.not-found', 'Resource not found'));
    const dtos = this.mapMany(entities).filter((d) => {
      if (action === 'restore') return (d.canRestore === undefined ? d.restorable : d.canRestore) === true;
      return (d.canDelete === undefined ? d.deletable : d.canDelete) === true;
    });
    const allowed = new Set(dtos.map((d) => String(d.id)));
    if (strict && (allowed.size !== ids.length || ids.some((id) => !allowed.has(id)))) {
      throw new ForbiddenException(apiError('core.repository.mutation-denied', 'Mutation not permitted'));
    }
    if (dtos.length) {
      const selected = dtos.map((d) => d.id);
      const changed = qr === undefined ? await this.repository[action](selected) : await this.repository[action](selected, qr);
      if (strict && !changed) throw new ConflictException(apiError('core.repository.no-change', 'No record was changed'));
    }
    return dtos;
  }
}
