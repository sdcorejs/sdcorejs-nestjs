import type { ObjectLiteral, QueryRunner, DeepPartial } from 'typeorm';
import type { Filter, PagingReq, PagingRes } from '@sdcorejs/utils/models';
import type { BaseRepositoryArgs } from './types/repository-args.types';
import type { RepositoryId, VersionedUpdateOptions } from './base-repository.interface';
import type { Dto } from './types/dto.types';
import type { SchemaOptions, SchemaPropOptions } from './decorators/schema.decorator';

/**
 * Public surface of `BaseService`. Depend on this (not the concrete class) when a service is
 * provided/injected by an interface DI token — e.g. `@Inject(IMyService)` — so consumers can
 * swap implementations and so `BaseController` accepts any conforming service.
 */
export interface IBaseService<T extends ObjectLiteral, TDto extends Dto<string | number>> {
  mapDTO(entity: T | undefined | null): TDto | undefined | null;

  /** Optional read runners must belong to this DataSource and have an active caller-owned transaction. */
  paging(req: PagingReq<T>, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<PagingRes<TDto>>;
  pagingDeleted(req: PagingReq<T>, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<PagingRes<TDto>>;
  all(filters?: Filter<T>[], args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<TDto[]>;
  search(keyword: string, filters?: Filter<T>[], qr?: QueryRunner): Promise<TDto[]>;
  detail(id: RepositoryId, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<TDto | null>;

  create(entity: DeepPartial<T>, qr?: QueryRunner): Promise<T>;
  import(entities: DeepPartial<T>[], qr?: QueryRunner): Promise<T[]>;
  update(id: RepositoryId, entity: DeepPartial<T>, qr?: QueryRunner): Promise<T>;
  updateVersioned?(id: RepositoryId, patch: DeepPartial<T>, options: VersionedUpdateOptions): Promise<T>;
  delete(id: RepositoryId, qr?: QueryRunner): Promise<TDto[]>;
  softDelete(id: RepositoryId, qr?: QueryRunner): Promise<TDto[]>;
  restore(id: RepositoryId, qr?: QueryRunner): Promise<TDto[]>;

  schema(): { schema: SchemaOptions; props: Record<string, SchemaPropOptions>; fields: string[] };
}
