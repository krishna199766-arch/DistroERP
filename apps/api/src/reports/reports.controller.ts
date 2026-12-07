import { Controller, Get, Param, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { ReportsService } from './reports.service';
import { DashboardService } from './dashboard.service';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService, private readonly dashboard: DashboardService) {}

  @Get('dashboard')
  home(@CurrentUser() user: SessionUser, @Query('on') on?: string) {
    return this.dashboard.get(user, on);
  }

  @Get()
  list(@CurrentUser() user: SessionUser) {
    return this.reports.list(user);
  }

  @Get('lookups')
  lookups(@CurrentUser() user: SessionUser) {
    return this.reports.lookups(user);
  }

  @Get(':key')
  run(@CurrentUser() user: SessionUser, @Param('key') key: string, @Query() q: Record<string, string>) {
    return this.reports.run(user, key, q);
  }
}
