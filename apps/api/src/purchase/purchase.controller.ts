import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { PurchaseInput, PurchaseService } from './purchase.service';
import { StockService } from '../stock/stock.service';
import { PermissionsService } from '../auth/permissions.service';

@Controller('purchases')
export class PurchaseController {
  constructor(private readonly purchases: PurchaseService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('q') q?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.purchases.list(user, q, from, to);
  }

  @Get('products')
  products(@CurrentUser() user: SessionUser) {
    return this.purchases.products(user);
  }

  @Get('suppliers')
  suppliers(@CurrentUser() user: SessionUser) {
    return this.purchases.suppliers(user);
  }

  @Get('last')
  last(@CurrentUser() user: SessionUser, @Query('productId', ParseIntPipe) productId: number, @Query('exclude') exclude?: string) {
    return this.purchases.lastPurchase(user, productId, exclude ? Number(exclude) : undefined);
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.purchases.get(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() body: PurchaseInput) {
    return this.purchases.create(user, body);
  }

  @Put(':id')
  update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: PurchaseInput) {
    return this.purchases.update(user, id, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.purchases.cancel(user, id);
  }
}

/** Batch-wise stock of a product (product master batch grid, purchase/sales pop-ups). */
@Controller('stock')
export class StockController {
  constructor(private readonly stock: StockService, private readonly permissions: PermissionsService) {}

  @Get('batches')
  async batches(@CurrentUser() user: SessionUser, @Query('productId', ParseIntPipe) productId: number, @Query('inStock') inStock?: string, @Query('godownId') godownId?: string) {
    await this.permissions.require(user, 'master.product', 'view');
    return this.stock.productBatches(user.companyId, productId, inStock === '1', godownId ? Number(godownId) : undefined);
  }

  /** Godowns for pickers (any signed-in user). */
  @Get('godowns')
  godowns(@CurrentUser() user: SessionUser) {
    return this.stock.godowns(user.companyId);
  }
}
