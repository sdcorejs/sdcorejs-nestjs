import { NotFoundException } from '@nestjs/common';
import { ValidationUtilities } from '@sdcorejs/utils/fns';
import { randomUUID } from 'node:crypto';
import { In, IsNull, type FindOptionsWhere, type QueryRunner } from 'typeorm';
import { apiError } from '../../../core/orm/types/api-response.types';
import { FileAttachment, type FileAttachmentTarget } from '../file-attachment.entity';
import { UploadedFile } from '../uploaded-file.entity';
import { UPLOADED_FILE_BATCH_LIMIT } from '../types';

function denied(): never {
  throw new NotFoundException(apiError('core.file.not-found', 'File not found'));
}

export function normalizeTarget(input: FileAttachmentTarget) {
  function part(raw: unknown, max = 64) {
    if (
      typeof raw !== 'string' ||
      !raw ||
      raw.trim() !== raw ||
      raw.length > max ||
      Array.from(raw).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    )
      denied();
    return raw;
  }
  const id = input?.resourceId;
  if (typeof id === 'number' && (!Number.isSafeInteger(id) || id < 1)) denied();
  const resourceId = part(typeof id === 'number' ? String(id) : id, 256);
  return {
    module: part(input?.module),
    resourceType: part(input?.resourceType),
    resourceId: ValidationUtilities.isUuid(resourceId) ? resourceId.toLowerCase() : resourceId,
    role: part(input?.role),
  };
}

/** Internal persistence. Entry through the authorized FileStorageService only. */
export async function reconcileAttachments(
  runner: QueryRunner,
  target: ReturnType<typeof normalizeTarget>,
  operation: 'attach' | 'detach' | 'sync',
  requested: string[],
  tenantId: string,
  actorId: string,
  authorizeFiles: (ids: string[]) => Promise<FindOptionsWhere<UploadedFile>>,
): Promise<void> {
  const key = { tenantId, ...target };
  // A target can have zero links. Row locks alone cannot serialize concurrent first assignments.
  await runner.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(key)]);
  const links = runner.manager.getRepository(FileAttachment);
  const files = runner.manager.getRepository(UploadedFile);
  const active = await links.find({ where: { ...key, detachedAt: IsNull() }, order: { sortOrder: 'ASC', id: 'ASC' } });
  const existing = active.map((row) => row.fileId);
  const desired =
    operation === 'sync'
      ? requested
      : operation === 'attach'
        ? [...new Set([...existing, ...requested])]
        : existing.filter((id) => !requested.includes(id));
  if (desired.length > UPLOADED_FILE_BATCH_LIMIT) denied();
  // Each authorization request respects the same limit as the public API, including full replacements.
  const ids = [...new Set([...existing, ...requested])].sort();
  if (!ids.length) return;
  const access = await authorizeFiles(ids.slice(0, UPLOADED_FILE_BATCH_LIMIT));
  if (ids.length > UPLOADED_FILE_BATCH_LIMIT) {
    const rest = await authorizeFiles(ids.slice(UPLOADED_FILE_BATCH_LIMIT));
    // The strictest owner predicate must apply to the whole locked set.
    if (rest.userId) access.userId = rest.userId;
  }
  const rows = await files
    .createQueryBuilder('f')
    .where({ ...access, tenantCode: tenantId, id: In(ids), status: 'ready', isTemporary: false })
    .orderBy('f.id', 'ASC')
    .setLock('pessimistic_write')
    .getMany();
  if (rows.length !== ids.length || rows.some((row) => row.isUsed && row.attachmentCount === 0)) denied();
  // Keep legacy single-owner assignments separate until their host explicitly migrates them.
  for (const link of active) {
    const position = desired.indexOf(link.fileId);
    if (position === link.sortOrder) continue;
    const update = await links.update(
      { ...key, id: link.id, detachedAt: IsNull() },
      position < 0 ? { detachedAt: () => 'clock_timestamp()', detachedBy: actorId } : { sortOrder: position },
    );
    if (update.affected !== 1) denied();
  }
  const additions = desired.flatMap((fileId, sortOrder) =>
    existing.includes(fileId) ? [] : [{ ...key, id: randomUUID(), fileId, sortOrder, attachedBy: actorId }],
  );
  if (additions.length) await links.insert(additions);
  for (const row of rows) {
    const delta = Number(desired.includes(row.id)) - Number(existing.includes(row.id));
    if (delta === 0) continue;
    const count = row.attachmentCount + delta;
    if (count < 0) denied();
    const result = await files.update(
      { ...access, tenantCode: tenantId, id: row.id, attachmentCount: row.attachmentCount },
      { attachmentCount: count, isUsed: count > 0 },
    );
    if (result.affected !== 1) denied();
  }
}
