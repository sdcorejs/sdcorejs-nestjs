import type { DeepPartial, EntityTarget, ObjectLiteral, QueryRunner } from 'typeorm';
import type { Filter, PagingReq, PagingRes } from '@sdcorejs/utils/models';
import type { BaseRepositoryArgs } from './types/repository-args.types';

export type RepositoryId = string | number;

/** Compare and increment a TypeORM @VersionColumn in the caller's transaction when supplied. */
export interface VersionedUpdateOptions {
  expectedVersion: number;
  transaction?: QueryRunner;
}

/**
 * Public surface of `BaseRepository`. Useful for DI-based mocking and ergonomic generics
 * in services that accept any concrete repository subclass.
 */
export interface IBaseRepository<T extends ObjectLiteral> {
  readonly target: EntityTarget<T>;

  /** Optional read runners must belong to this DataSource and have an active caller-owned transaction. */
  paging(req: PagingReq<T>, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<PagingRes<T>>;
  pagingDeleted(req: PagingReq<T>, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<PagingRes<T>>;
  all(filters?: Filter<T>[], args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<T[]>;
  search(keyword: string, filters?: Filter<T>[], qr?: QueryRunner): Promise<T[]>;
  detail(id: RepositoryId, args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<T | null>;
  /** Find the authorized subset of unique ids using the repository's active tenancy scope. */
  findByIds(ids: RepositoryId[], args?: BaseRepositoryArgs<T>, qr?: QueryRunner): Promise<T[]>;

  /** Optional on custom adapters. BaseRepository locks the scoped rows until the owning transaction completes. */
  withLockedIds?<R>(ids: RepositoryId[], work: (rows: T[], runner: QueryRunner) => Promise<R>, qr?: QueryRunner): Promise<R>;
  create(entity: DeepPartial<T>, qr?: QueryRunner): Promise<T>;
  update(entity: DeepPartial<T>, qr?: QueryRunner): Promise<T>;
  /** Optional for existing custom adapters. BaseRepository implements this operation. */
  updateVersioned?(id: RepositoryId, patch: DeepPartial<T>, options: VersionedUpdateOptions): Promise<T>;
  delete(id: RepositoryId | RepositoryId[], qr?: QueryRunner): Promise<boolean>;
  softDelete(id: RepositoryId | RepositoryId[], qr?: QueryRunner): Promise<boolean>;
  restore(id: RepositoryId | RepositoryId[], qr?: QueryRunner): Promise<boolean>;
  import(entities: DeepPartial<T>[], qr?: QueryRunner): Promise<T[]>;
}
