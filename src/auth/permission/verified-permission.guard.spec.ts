import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ContextService } from '../../core/context/context.service';
import { HasAnyPermission } from './decorators';
import { VerifiedPermissionGuard } from './verified-permission.guard';

class Routes {
  @HasAnyPermission('write', 'admin')
  change() {
    return true;
  }
  read() {
    return true;
  }
}
function route(key: keyof Routes) {
  return { getHandler: () => Routes.prototype[key], getClass: () => Routes } as unknown as ExecutionContext;
}
describe('VerifiedPermissionGuard', () => {
  const context = new ContextService();
  const strategy = { load: jest.fn(async () => ['write']) };
  const guard = new VerifiedPermissionGuard(new Reflector(), strategy, context);
  beforeEach(() => strategy.load.mockClear());
  it('requires a verified user even for routes without permission metadata', async () => {
    await expect(guard.canActivate(route('read'))).rejects.toBeInstanceOf(UnauthorizedException);
    await context.run({}, async () => {
      context.setIdentity({ userId: 'u', permissions: ['admin'] }, 'trusted-headers');
      await expect(guard.canActivate(route('change'))).rejects.toBeInstanceOf(UnauthorizedException);
      context.setIdentity({ tenant: 't' }, 'verified-principal');
      await expect(guard.canActivate(route('read'))).rejects.toBeInstanceOf(UnauthorizedException);
      expect(strategy.load).not.toHaveBeenCalled();
    });
  });
  it('does not overwrite newer permission state while an earlier lookup is pending', async () => {
    await context.run({}, async () => {
      context.setIdentity({ userId: 'u', tenant: 'a', permissionVersion: '1' }, 'verified-principal');
      strategy.load.mockImplementationOnce(async () => {
        context.setIdentity({ userId: 'u', tenant: 'a', permissionVersion: '2', permissions: [] }, 'verified-principal');
        return ['write'];
      });
      await expect(guard.canActivate(route('change'))).rejects.toBeInstanceOf(UnauthorizedException);
      expect(context.permissions).toEqual([]);
    });
  });
  it('loads only when required, uses the verified identity and clears the cache on identity change', async () => {
    await context.run({}, async () => {
      context.setIdentity({ userId: 'u', tenant: 'a' }, 'verified-principal');
      expect(await guard.canActivate(route('read'))).toBe(true);
      expect(strategy.load).not.toHaveBeenCalled();
      expect(await guard.canActivate(route('change'))).toBe(true);
      expect(await guard.canActivate(route('change'))).toBe(true);
      expect(strategy.load).toHaveBeenCalledTimes(1);
      expect(context.permissions).toEqual(['write']);
      context.setIdentity({ userId: 'v', tenant: 'b', permissions: [] }, 'verified-principal');
      await expect(guard.canActivate(route('change'))).rejects.toBeInstanceOf(ForbiddenException);
      context.setIdentity({ userId: 'v', tenant: 'b', permissions: ['admin'] }, 'verified-principal');
      expect(await guard.canActivate(route('change'))).toBe(true);
    });
  });
});
