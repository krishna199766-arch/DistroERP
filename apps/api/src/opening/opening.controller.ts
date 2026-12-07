import { Body, Controller, Get, Put } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { OpeningService, OpeningStockLine } from './opening.service';

@Controller('opening')
export class OpeningController {
  constructor(private readonly opening: OpeningService) {}

  @Get('products')
  products(@CurrentUser() user: SessionUser) {
    return this.opening.products(user);
  }

  @Get('stock')
  stock(@CurrentUser() user: SessionUser) {
    return this.opening.getStock(user);
  }

  @Put('stock')
  saveStock(@CurrentUser() user: SessionUser, @Body() body: { lines: OpeningStockLine[] }) {
    return this.opening.saveStock(user, body);
  }

  @Get('balances')
  balances(@CurrentUser() user: SessionUser) {
    return this.opening.getBalances(user);
  }

  @Put('balances')
  saveBalances(@CurrentUser() user: SessionUser, @Body() body: { rows: { id: number; amount: number | string; drCr: string }[] }) {
    return this.opening.saveBalances(user, body);
  }
}
