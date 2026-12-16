import 'reflect-metadata';
import { Column, Entity, type DataSource } from 'typeorm';
import { createTestDataSource } from '../../fixtures/pg-mem-datasource';
import { BaseEntity } from '../../../src/core/orm/base-entity';
import { WithAudit, WithTimestamps } from '../../../src/core/orm/mixins';
import { BaseRepository } from '../../../src/core/orm/base-repository';
import { ContextService } from '../../../src/core/context/context.service';
import { DefaultAuditStrategy } from '../../../src/core/audit/default-audit.strategy';
import type { HistoryEntry } from '../../../src/core/orm/history';
import type { IAuditStrategy } from '../../../src/core/audit/strategy.interface';

@Entity('audit_product')
class AuditProduct extends WithAudit(BaseEntity) {
  @Column() name!: string;
  @Column({ select: false, nullable: true, name: 'hidden_note' }) hiddenNote?: string;
}

@Entity('ts_only_product')
class TsOnlyProduct extends WithTimestamps(BaseEntity) {
  @Column() name!: string;
}

class AuditRepo extends BaseRepository<AuditProduct> {
  constructor(ds: DataSource, opts: ConstructorParameters<typeof BaseRepository>[2]) {
    super(AuditProduct, ds, opts);
  }
}
class TsOnlyRepo extends BaseRepository<TsOnlyProduct> {
  constructor(ds: DataSource, opts: ConstructorParameters<typeof BaseRepository>[2]) {
    super(TsOnlyProduct, ds, opts);
  }
}

describe('BaseRepository audit integration', () => {
  let ds: DataSource;
  let ctx: ContextService;

  beforeEach(async () => {
    ds = await createTestDataSource([AuditProduct, TsOnlyProduct]);
    ctx = new ContextService();
  });
  afterEach(async () => {
    await ds.destroy();
  });

  it('no auditStrategy → no audit fields filled', async () => {
    const repo = new AuditRepo(ds, undefined);
    const e = await repo.create({ name: 'X' });
    expect(e.createdBy).toBeNull();
  });

  it('with DefaultAuditStrategy + ctx → fills createdBy + updatedBy on create', async () => {
    const strategy = new DefaultAuditStrategy(ctx);
    const repo = new AuditRepo(ds, { auditStrategy: strategy, contextService: ctx });
    await ctx.run({ userId: '00000000-0000-4000-a000-000000000001', permissions: [] }, async () => {
      const e = await repo.create({ name: 'X' });
      expect(e.createdBy).toBe('00000000-0000-4000-a000-000000000001');
      expect(e.updatedBy).toBe('00000000-0000-4000-a000-000000000001');
      expect(e.modifiedBy).toBe(e.updatedBy);
      expect(e.createdBySnapshot).toBeNull();
      expect(e.updatedBySnapshot).toBeNull();
      // creator / modifier snapshots are NOT filled by DefaultAuditStrategy — domain concern.
      expect(e.creator).toBeNull();
      expect(e.modifier).toBeNull();
    });
  });

  it('hydrates imports and history with canonical keys and excludes non-selected columns', async () => {
    const record = jest.fn(async (_event: HistoryEntry) => undefined);
    const repo = new AuditRepo(ds, {
      auditStrategy: new DefaultAuditStrategy(ctx),
      contextService: ctx,
      logHistory: 'required',
      historyRecorder: { record },
    });
    const userId = '00000000-0000-4000-a000-000000000001';
    const [saved] = await ctx.run({ userId }, () => repo.import([{ name: 'import', hiddenNote: 'private' }]));
    expect(saved.updatedBy).toBe(userId);
    expect(saved.modifiedBy).toBe(userId);
    expect(Object.keys(saved)).not.toContain('modifiedBy');
    expect(saved.hiddenNote).toBeUndefined();
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'IMPORT', tableId: saved.id, toData: expect.objectContaining({ updatedBy: userId }) }),
    );
    expect(JSON.stringify(record.mock.calls[0][0].toData)).not.toContain('private');
    await repo.softDelete(saved.id);
    await repo.restore(saved.id);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'SOFT_DELETE', toData: expect.objectContaining({ deletedAt: expect.any(Date) }) }),
    );
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ type: 'RESTORE', toData: expect.objectContaining({ deletedAt: null }) }));
  });

  it('accepts legacy actor snapshots on repository patches and emits canonical JSON', async () => {
    const repo = new AuditRepo(ds, undefined);
    const userId = '00000000-0000-4000-a000-000000000001';
    const actor = { id: userId, username: 'admin', fullName: 'Admin' };
    const row = await repo.create({ name: 'old input', creator: actor });
    const saved = await repo.update({ id: row.id, modifiedBy: userId, modifier: actor });
    expect(saved).toMatchObject({ createdBySnapshot: actor, updatedBySnapshot: actor, updatedBy: userId });
    expect(saved.modifier).toEqual(actor);
    expect(Object.keys(saved)).not.toContain('creator');
    expect(Object.keys(saved)).not.toContain('modifier');
  });

  it('skips audit fill when ctx.userId is undefined', async () => {
    const strategy = new DefaultAuditStrategy(ctx);
    const repo = new AuditRepo(ds, { auditStrategy: strategy, contextService: ctx });
    const e = await repo.create({ name: 'X' });
    expect(e.createdBy).toBeNull();
    expect(e.modifiedBy).toBeNull();
  });

  it('WithTimestamps-only entity gets timestamps but no audit user fields', async () => {
    const strategy = new DefaultAuditStrategy(ctx);
    const repo = new TsOnlyRepo(ds, { auditStrategy: strategy, contextService: ctx });
    await ctx.run({ userId: '00000000-0000-4000-a000-000000000001' }, async () => {
      const e = await repo.create({ name: 'X' });
      expect(e.createdAt).toBeDefined();
      // No createdBy/modifier columns exist on this entity.
      expect((e as { createdBy?: string }).createdBy).toBeUndefined();
    });
  });

  it('update fires onUpdate (updatedBy refreshed, createdBy unchanged)', async () => {
    const strategy = new DefaultAuditStrategy(ctx);
    const repo = new AuditRepo(ds, { auditStrategy: strategy, contextService: ctx });
    const created = await ctx.run({ userId: '00000000-0000-4000-a000-000000000001' }, async () => repo.create({ name: 'orig' }));
    await ctx.run({ userId: '00000000-0000-4000-a000-000000000002' }, async () =>
      repo.update({ id: created.id, name: 'changed' } as never),
    );
    const reloaded = await ds.getRepository(AuditProduct).findOneBy({ id: created.id });
    expect(reloaded?.createdBy).toBe('00000000-0000-4000-a000-000000000001');
    expect(reloaded?.updatedBy).toBe('00000000-0000-4000-a000-000000000002');
    expect(reloaded?.modifiedBy).toBe(reloaded?.updatedBy);
  });
});

describe('Custom IAuditStrategy override', () => {
  it('user-supplied strategy replaces default behavior', async () => {
    const calls: string[] = [];
    const custom: IAuditStrategy = {
      onCreate: (e) => {
        calls.push('create');
        (e as Record<string, unknown>).createdBy = '00000000-0000-4000-a000-000000000099';
      },
      onUpdate: () => calls.push('update'),
      onSoftDelete: () => calls.push('soft'),
    };
    const ds = await createTestDataSource([AuditProduct]);
    const repo = new AuditRepo(ds, { auditStrategy: custom });
    const e = await repo.create({ name: 'X' });
    expect(calls).toEqual(['create']);
    expect(e.createdBy).toBe('00000000-0000-4000-a000-000000000099');
    await ds.destroy();
  });
});
