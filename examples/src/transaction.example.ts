import { Column, DataSource, DeleteDateColumn, Entity, PrimaryColumn, VersionColumn } from 'typeorm';
import {
  BaseController,
  BaseRepository,
  BaseService,
  Scoped,
  runInTransaction,
  type ActionFlags,
  type Dto,
  type ITenancyStrategy,
} from '@sdcorejs/nestjs/core';

// Host owns the table, migration and tenant strategy. No public routes are registered here.
@Entity()
class Entry {
  @Scoped() @PrimaryColumn('text') workspace!: string;
  @PrimaryColumn('integer') id!: number;
  @Column('text') title!: string;
  @Column('boolean') locked!: boolean;
  @VersionColumn() revision!: number;
  @DeleteDateColumn() deletedAt?: Date | null;
}

class EntryRepository extends BaseRepository<Entry> {
  constructor(ds: DataSource, tenancyStrategy: ITenancyStrategy) {
    super(Entry, ds, { idType: 'integer', tenancyStrategy });
  }
}

interface EntryDto extends Dto<number>, ActionFlags<'archive' | 'rename'> {
  title: string;
  revision: number;
}

class Entries extends BaseService<Entry, EntryDto> {
  constructor(repo: EntryRepository) {
    super(repo, { mutationPolicy: 'strict', requireCanUpdate: true });
  }

  mapDTO(row?: Entry | null): EntryDto | null {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      revision: row.revision,
      canArchive: !row.locked && !row.deletedAt,
      canRename: !row.locked && !row.deletedAt,
      canUpdate: !row.locked && !row.deletedAt,
      canDelete: !row.locked && !row.deletedAt,
      canRestore: !row.locked && !!row.deletedAt,
    };
  }
}

export class EntriesController extends BaseController<Entry, EntryDto> {
  constructor(service: Entries) {
    super(service, { deleteMode: 'soft' });
  }
}

export function renameAndArchivePrevious(
  ds: DataSource,
  tenancy: ITenancyStrategy,
  id: number,
  title: string,
  expectedVersion: number,
  previousId: number,
) {
  const service = new Entries(new EntryRepository(ds, tenancy));
  return runInTransaction(ds, async (transaction) => {
    const updated = await service.updateVersioned(id, { title }, { expectedVersion, transaction });
    await service.softDelete(previousId, transaction);
    return service.mapDTO(updated);
  });
}
