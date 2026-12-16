/**
 * Marker interface for entity DTOs returned by `BaseService.mapDTO()`.
 *
 * `deletable` / `restorable` are used by `BaseService.delete()` / `.softDelete()` / `.restore()`
 * to select eligible rows. Set each flag only when domain state permits that operation.
 * The application must also authorize the caller.
 */
export interface Dto<TId extends string | number = string> {
  id: TId;
  deletable?: boolean;
  restorable?: boolean;
}
