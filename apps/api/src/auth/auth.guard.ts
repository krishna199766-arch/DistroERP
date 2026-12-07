import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PORTAL, IS_PUBLIC, IS_REP } from './auth.types';

/**
 * Global guard: every route needs a valid Bearer token unless marked @Public().
 * Customer portal tokens open only @PortalRoute() routes, rep app tokens only @RepRoute() routes, and staff tokens
 * never open either.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Please sign in');
    let payload: { kind?: string };
    try {
      payload = await this.jwt.verifyAsync(header.slice(7));
    } catch {
      throw new UnauthorizedException('Your session has expired. Please sign in again.');
    }
    const portalRoute = this.reflector.getAllAndOverride<boolean>(IS_PORTAL, [ctx.getHandler(), ctx.getClass()]);
    const repRoute = this.reflector.getAllAndOverride<boolean>(IS_REP, [ctx.getHandler(), ctx.getClass()]);
    const wanted = portalRoute ? 'PORTAL' : repRoute ? 'REP' : 'STAFF';
    const kind = payload.kind === 'PORTAL' || payload.kind === 'REP' ? payload.kind : 'STAFF';
    if (wanted !== kind) throw new ForbiddenException('This page is not available with your sign-in.');
    req.user = payload;
    return true;
  }
}
