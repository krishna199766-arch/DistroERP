import { BadRequestException, Body, Controller, Get, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from './permissions.service';
import { CurrentUser, Public, SessionUser } from './auth.types';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
  ) {}

  /** Companies and their financial years, for the login screen. */
  @Public()
  @Get('companies')
  async companies() {
    return this.prisma.company.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        city: true,
        years: { select: { id: true, name: true, isClosed: true }, orderBy: { startDate: 'desc' } },
      },
    });
  }

  @Public()
  @Post('login')
  async login(@Body() body: { username?: string; password?: string; companyId?: number; fyId?: number }) {
    const { username, password, companyId, fyId } = body ?? {};
    if (!username || !password || !companyId || !fyId) {
      throw new BadRequestException('Select a company and year, and enter your username and password.');
    }
    const user = await this.prisma.user.findUnique({ where: { username: username.trim().toLowerCase() }, include: { role: true } });
    if (!user || !user.isActive || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException('Username or password is incorrect.');
    }
    const year = await this.prisma.financialYear.findFirst({ where: { id: Number(fyId), companyId: Number(companyId) } });
    if (!year) throw new BadRequestException('That financial year does not belong to the selected company.');

    const session: SessionUser = {
      userId: user.id,
      username: user.username,
      roleId: user.roleId,
      isSystemRole: user.role.isSystem,
      companyId: Number(companyId),
      fyId: year.id,
    };
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit.log(session, 'User', String(user.id), 'LOGIN');
    return { token: await this.jwt.signAsync(session), ...(await this.me(session)) };
  }

  /** Everything the web app needs after login: who, where, which menus. */
  @Get('me')
  async me(@CurrentUser() session: SessionUser) {
    const [user, company, year, menus] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: session.userId }, include: { role: true } }),
      this.prisma.company.findUniqueOrThrow({ where: { id: session.companyId } }),
      this.prisma.financialYear.findUniqueOrThrow({ where: { id: session.fyId } }),
      this.permissions.menusFor(session),
    ]);
    return {
      user: { id: user.id, username: user.username, fullName: user.fullName, role: user.role.name },
      company: { id: company.id, code: company.code, name: company.name, stateCode: company.stateCode },
      year: { id: year.id, name: year.name, startDate: year.startDate, endDate: year.endDate, isClosed: year.isClosed },
      menus,
    };
  }

  @Post('change-password')
  async changePassword(@CurrentUser() session: SessionUser, @Body() body: { oldPassword?: string; newPassword?: string }) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: session.userId } });
    if (!body.oldPassword || !(await bcrypt.compare(body.oldPassword, user.passwordHash))) {
      throw new BadRequestException('Current password is incorrect.');
    }
    if (!body.newPassword || body.newPassword.length < 8) {
      throw new BadRequestException('New password must be at least 8 characters.');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(body.newPassword, 10) } });
    return { ok: true };
  }
}
