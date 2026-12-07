import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

/** What we put inside the JWT and attach to every request. */
export interface SessionUser {
  userId: number;
  username: string;
  roleId: number;
  isSystemRole: boolean;
  companyId: number;
  fyId: number;
}

/** Inside a customer portal token (module 34): a customer, never a staff user. */
export interface PortalSession {
  kind: 'PORTAL';
  accountId: number;
  partyId: number;
  companyId: number;
}

/** Inside a sales rep app token (module 33): a rep, never a staff user. */
export interface RepSession {
  kind: 'REP';
  accountId: number;
  repId: number;
  companyId: number;
}

export const IS_PUBLIC = 'isPublic';
export const IS_PORTAL = 'isPortal';
/** Marks a customer-portal route: only portal tokens may call it, and portal tokens may call nothing else. */
export const PortalRoute = () => SetMetadata(IS_PORTAL, true);
export const IS_REP = 'isRep';
/** Marks a rep-app route: only rep tokens may call it, and rep tokens may call nothing else. */
export const RepRoute = () => SetMetadata(IS_REP, true);
/** Marks a route that does not need a logged-in user (login screen data, health check). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): SessionUser => {
  return ctx.switchToHttp().getRequest().user;
});

export const CurrentPortal = createParamDecorator((_: unknown, ctx: ExecutionContext): PortalSession => {
  return ctx.switchToHttp().getRequest().user;
});

export const CurrentRep = createParamDecorator((_: unknown, ctx: ExecutionContext): RepSession => {
  return ctx.switchToHttp().getRequest().user;
});
