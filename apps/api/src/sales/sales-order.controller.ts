import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { OrderInput, SalesOrderService } from './sales-order.service';

@Controller('sales-orders')
export class SalesOrderController {
  constructor(private readonly orders: SalesOrderService) {}

  @Get()
  list(
    @CurrentUser() user: SessionUser,
    @Query('q') q?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('show') show?: string, @Query('customerId') customerId?: string,
    @Query('kind') kind?: string,
  ) {
    return this.orders.list(user, { q, from, to, show, kind, customerId: customerId ? Number(customerId) : undefined });
  }

  @Post(':id/convert')
  convert(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { docDate?: string }) {
    return this.orders.convert(user, id, body?.docDate);
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.orders.get(user, id);
  }

  @Get(':id/to-bill')
  toBill(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.orders.toBill(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() body: OrderInput) {
    return this.orders.create(user, body);
  }

  @Put(':id')
  update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: OrderInput) {
    return this.orders.update(user, id, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.orders.cancel(user, id);
  }

  @Post(':id/close')
  close(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason?: string }) {
    return this.orders.close(user, id, body?.reason);
  }

  @Post(':id/reopen')
  reopen(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.orders.close(user, id, undefined, true);
  }
}
