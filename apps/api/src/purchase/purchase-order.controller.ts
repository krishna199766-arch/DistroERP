import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { PoInput, PurchaseOrderService } from './purchase-order.service';

@Controller('purchase-orders')
export class PurchaseOrderController {
  constructor(private readonly orders: PurchaseOrderService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('q') q?: string, @Query('show') show?: string, @Query('supplierId') supplierId?: string) {
    return this.orders.list(user, { q, show, supplierId: supplierId ? Number(supplierId) : undefined });
  }

  @Get('suggest')
  suggest(@CurrentUser() user: SessionUser, @Query('supplierId') supplierId?: string) {
    return this.orders.suggest(user, supplierId ? Number(supplierId) : undefined);
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.orders.get(user, id);
  }

  @Get(':id/to-receive')
  toReceive(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.orders.toReceive(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() body: PoInput) {
    return this.orders.create(user, body);
  }

  @Put(':id')
  update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: PoInput) {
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
