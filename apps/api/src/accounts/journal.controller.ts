import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { JournalInput, JournalService } from './journal.service';

/** /journals?type=JOURNAL|EXPENSE */
@Controller('journals')
export class JournalController {
  constructor(private readonly journals: JournalService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('type') type: string, @Query('q') q?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.journals.list(user, type, q, from, to);
  }

  @Get('ledgers')
  ledgers(@CurrentUser() user: SessionUser, @Query('type') type: string) {
    return this.journals.ledgers(user, type);
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.journals.get(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Query('type') type: string, @Body() body: JournalInput) {
    return this.journals.create(user, type, body);
  }

  @Put(':id')
  update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: JournalInput) {
    return this.journals.update(user, id, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.journals.cancel(user, id);
  }
}
