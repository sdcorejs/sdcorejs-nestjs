import { type CanActivate, type ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ContextService } from '../../core/context/context.service';
import { apiError } from '../../core/orm/types/api-response.types';
import type { IPermissionStrategy } from './strategy.interface';
import { PERMISSION_METADATA_KEY, PERMISSION_STRATEGY } from './tokens';

export function enforcePermissions(strategy: IPermissionStrategy, required: string[], codes: string[]): boolean {
  if (!required.some((code) => (strategy.check ? strategy.check(codes, code) : codes.includes(code)))) {
    throw new ForbiddenException(apiError('core.permission.forbidden', 'You do not have permission to perform this action', { required }));
  }
  return true;
}

/**
 * Authorization for application-owned sessions. Run AFTER a guard has authenticated
 * the request and populated ContextService. Never trusts req.user or headers.
 */
@Injectable()
export class VerifiedPermissionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PERMISSION_STRATEGY) private readonly strategy: IPermissionStrategy,
    @Inject(ContextService) private readonly context: ContextService,
  ) {}

  async canActivate(exec: ExecutionContext): Promise<boolean> {
    const ctx = this.context.store;
    if (ctx?.identitySource !== 'verified-principal' || typeof ctx.userId !== 'string' || !ctx.userId.trim()) {
      throw new UnauthorizedException(apiError('core.context.verified-principal-missing', 'Verified principal is required'));
    }
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSION_METADATA_KEY, [exec.getHandler(), exec.getClass()]);
    if (!required?.length) return true;
    const { userId, tenant, permissionVersion, permissions, roles } = ctx;
    const codes = permissions ?? (await this.strategy.load(ctx));
    // A newer identity or permission snapshot must win over an earlier asynchronous lookup.
    if (
      ctx.userId !== userId ||
      ctx.tenant !== tenant ||
      ctx.permissionVersion !== permissionVersion ||
      ctx.roles !== roles ||
      ctx.permissions !== permissions ||
      ctx.identitySource !== 'verified-principal'
    ) {
      throw new UnauthorizedException(
        apiError('core.context.identity-conflict', 'Verified principal conflicts with trusted gateway identity'),
      );
    }
    if (!Array.isArray(codes) || !codes.every((code) => typeof code === 'string')) {
      throw new ForbiddenException(apiError('core.permission.forbidden', 'You do not have permission to perform this action'));
    }
    this.context.set('permissions', [...codes]);
    return enforcePermissions(this.strategy, required, codes);
  }
}
