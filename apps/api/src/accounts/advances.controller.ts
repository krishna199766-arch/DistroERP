import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { AdvancesService, ApplyInput } from './advances.service';

@Controller('advances')
export class AdvancesController {
  constructor(private readonly advances: AdvancesService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('kind') kind: string, @Query('partyId') partyId?: string) {
    return this.advances.list(user, kind, partyId ? Number(partyId) : undefined);
  }

  @Post('apply')
  apply(@CurrentUser() user: SessionUser, @Body() body: ApplyInput) {
    return this.advances.apply(user, body);
  }

  @Post('release')
  release(@CurrentUser() user: SessionUser, @Body() body: { voucherId: number; billType: string; billId: number | null }) {
    return this.advances.release(user, body);
  }
}
