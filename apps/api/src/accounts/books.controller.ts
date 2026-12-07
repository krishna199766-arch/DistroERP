import { Controller, Get, ParseIntPipe, Post, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { BooksService } from './books.service';

@Controller('books')
export class BooksController {
  constructor(private readonly books: BooksService) {}

  @Get('ledgers')
  ledgers(@CurrentUser() user: SessionUser) {
    return this.books.ledgers(user);
  }

  @Get('ledger')
  ledger(@CurrentUser() user: SessionUser, @Query('ledgerId', ParseIntPipe) ledgerId: number, @Query('from') from?: string, @Query('to') to?: string) {
    return this.books.ledgerStatement(user, ledgerId, from, to);
  }

  @Get('cashbook')
  cashbook(@CurrentUser() user: SessionUser, @Query('accountId') accountId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.books.cashBook(user, accountId ? Number(accountId) : undefined, from, to);
  }

  @Get('daybook')
  daybook(@CurrentUser() user: SessionUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.books.dayBook(user, from, to);
  }

  @Get('trial-balance')
  trialBalance(@CurrentUser() user: SessionUser, @Query('asOf') asOf?: string) {
    return this.books.trialBalance(user, asOf);
  }

  @Get('profit-loss')
  profitLoss(@CurrentUser() user: SessionUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.books.profitLoss(user, from, to);
  }

  @Get('balance-sheet')
  balanceSheet(@CurrentUser() user: SessionUser, @Query('asOf') asOf?: string) {
    return this.books.balanceSheet(user, asOf);
  }

  @Post('rebuild')
  rebuild(@CurrentUser() user: SessionUser) {
    return this.books.rebuild(user);
  }
}
