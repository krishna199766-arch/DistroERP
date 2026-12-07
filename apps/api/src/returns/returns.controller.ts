import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { ReturnInput, ReturnsService } from './returns.service';

/** /returns?kind=SALES|PURCHASE */
@Controller('returns')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('kind') kind: string, @Query('q') q?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.returns.list(user, kind, q, from, to);
  }

  @Get('parties')
  parties(@CurrentUser() user: SessionUser, @Query('kind') kind: string) {
    return this.returns.parties(user, kind);
  }

  @Get('bills')
  bills(@CurrentUser() user: SessionUser, @Query('kind') kind: string, @Query('partyId', ParseIntPipe) partyId: number) {
    return this.returns.bills(user, kind, partyId);
  }

  @Get('products')
  products(@CurrentUser() user: SessionUser, @Query('kind') kind: string) {
    return this.returns.products(user, kind);
  }

  @Get('batches')
  batches(@CurrentUser() user: SessionUser, @Query('kind') kind: string, @Query('productId', ParseIntPipe) productId: number, @Query('godownId') godownId?: string) {
    return this.returns.batches(user, kind, productId, godownId ? Number(godownId) : undefined);
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.returns.get(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Query('kind') kind: string, @Body() body: ReturnInput) {
    return this.returns.create(user, kind, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.returns.cancel(user, id);
  }
}
