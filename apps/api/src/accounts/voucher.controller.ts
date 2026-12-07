import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { VoucherInput, VoucherService } from './voucher.service';

/** /vouchers?type=RECEIPT|PAYMENT … plus the outstanding report. */
@Controller()
export class VoucherController {
  constructor(private readonly vouchers: VoucherService) {}

  @Get('vouchers')
  list(@CurrentUser() user: SessionUser, @Query('type') type: string, @Query('q') q?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.vouchers.list(user, type, q, from, to);
  }

  @Get('vouchers/accounts')
  accounts(@CurrentUser() user: SessionUser) {
    return this.vouchers.accounts(user);
  }

  @Get('vouchers/parties')
  parties(@CurrentUser() user: SessionUser, @Query('type') type: string) {
    return this.vouchers.parties(user, type);
  }

  @Get('vouchers/open-bills')
  openBills(@CurrentUser() user: SessionUser, @Query('type') type: string, @Query('partyId', ParseIntPipe) partyId: number, @Query('exclude') exclude?: string) {
    return this.vouchers.openBills(user, type, partyId, exclude ? Number(exclude) : undefined);
  }

  @Get('vouchers/:id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.vouchers.get(user, id);
  }

  @Post('vouchers')
  create(@CurrentUser() user: SessionUser, @Query('type') type: string, @Body() body: VoucherInput) {
    return this.vouchers.create(user, type, body);
  }

  @Put('vouchers/:id')
  update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: VoucherInput) {
    return this.vouchers.update(user, id, body);
  }

  @Post('vouchers/:id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.vouchers.cancel(user, id);
  }

  @Get('outstanding')
  report(@CurrentUser() user: SessionUser, @Query('kind') kind: string) {
    return this.vouchers.report(user, kind);
  }
}
