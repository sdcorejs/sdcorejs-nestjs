/**
 * Row-level actions computed by a trusted DTO mapper. Add domain verbs with
 * `ActionFlags<'approve' | 'cancel' | 'retryPayment'>`. Absence never grants an action.
 */
export type ActionFlags<TAction extends string> = {
  [Action in TAction as `can${Capitalize<Action>}`]?: boolean;
};

export interface Dto<TId extends string | number = string> {
  id: TId;
  // Keep concrete declarations for TypeScript-based schema generators.
  canRead?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
  canRestore?: boolean;
  /** @deprecated Use canDelete. */
  deletable?: boolean;
  /** @deprecated Use canRestore. */
  restorable?: boolean;
}
