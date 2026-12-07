import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { SaleInput, SalesService } from './sales.service';

@Controller('sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get()
  list(
    @CurrentUser() user: SessionUser,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('customerId') customerId?: string,
  ) {
    return this.sales.list(user, q, from, to, customerId ? Number(customerId) : undefined);
  }

  @Get('products')
  products(@CurrentUser() user: SessionUser) {
    return this.sales.products(user);
  }

  @Get('customers')
  customers(@CurrentUser() user: SessionUser) {
    return this.sales.customers(user);
  }

  @Get('batches')
  batches(@CurrentUser() user: SessionUser, @Query('productId', ParseIntPipe) productId: number, @Query('godownId') godownId?: string) {
    return this.sales.batches(user, productId, godownId ? Number(godownId) : undefined);
  }

  @Get('customer-info')
  customerInfo(@CurrentUser() user: SessionUser, @Query('customerId', ParseIntPipe) customerId: number, @Query('exclude') exclude?: string) {
    return this.sales.customerInfo(user, customerId, exclude ? Number(exclude) : undefined);
  }

  @Get('pricing')
  pricing(@CurrentUser() user: SessionUser, @Query('customerId', ParseIntPipe) customerId: number, @Query('date') date?: string) {
    return this.sales.pricing(user, customerId, date);
  }

  @Get('last-rate')
  lastRate(@CurrentUser() user: SessionUser, @Query('productId', ParseIntPipe) productId: number, @Query('customerId') customerId?: string) {
    return this.sales.lastRate(user, productId, customerId ? Number(customerId) : undefined);
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.sales.get(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() body: SaleInput) {
    return this.sales.create(user, body);
  }

  @Put(':id')
  update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: SaleInput) {
    return this.sales.update(user, id, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.sales.cancel(user, id);
  }

  @Post(':id/printed')
  printed(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.sales.markPrinted(user, id);
  }
}
