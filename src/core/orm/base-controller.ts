import { Body, Delete, Get, Param, Post, Query } from '@nestjs/common';
import type { ObjectLiteral } from 'typeorm';
import type { Filter, PagingReq } from '@sdcorejs/utils/models';
import type { IBaseService } from './base-service.interface';
import type { Dto } from './types/dto.types';
import { ApiResponse } from './types/api-response.types';

export interface BaseControllerOptions {
  /** Default is the existing hard delete. No additional routes are registered. */
  deleteMode?: 'hard' | 'soft';
}

/**
 * REST controller skeleton paired with `BaseService<T, TDto>`. Subclass with `@Controller('path')`
 * to mount the standard endpoint set:
 *
 *   POST   /search    → service.search(keyword, filters)
 *   POST   /paging    → service.paging(req)   (pageSize capped at 200)
 *   GET    /:id       → service.detail(id)
 *   DELETE /:id       → service.delete(id)
 *
 * `all()` (unbounded fetch), soft-delete, restore, and paging-deleted live on `BaseService` for code
 * paths that need them but are NOT exposed by default at the controller layer — a full-table read is
 * rarely safe to expose generically. Add an `@Get('all')` in your subclass for the specific entities
 * where it is appropriate.
 *
 * Add `@HasPermission(...)` per endpoint in your subclass (override + super-call) to enforce
 * permission checks per route.
 */
export abstract class BaseController<T extends ObjectLiteral, TDto extends Dto<string | number>> {
  constructor(
    protected readonly baseService: IBaseService<T, TDto>,
    private readonly controllerOptions: BaseControllerOptions = {},
  ) {}

  @Post('search')
  async search(@Query('keyword') keyword: string, @Body() filters: Filter<T>[]) {
    return ApiResponse.ok(await this.baseService.search(keyword, filters));
  }

  @Post('paging')
  async paging(@Body() req: PagingReq<T>) {
    return ApiResponse.ok(await this.baseService.paging(req));
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    return ApiResponse.ok(await this.baseService.detail(id));
  }

  @Delete(':id')
  async delete(@Param('id') id: string) {
    if (this.controllerOptions.deleteMode === 'soft') await this.baseService.softDelete(id);
    else await this.baseService.delete(id);
    return ApiResponse.noContent();
  }
}
