import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { MastersService } from './masters.service';

/** Generic REST endpoints for every master listed in master-config.ts. */
@Controller('masters/:entity')
export class MastersController {
  constructor(private readonly masters: MastersService) {}

  @Get()
  list(
    @Param('entity') entity: string,
    @CurrentUser() user: SessionUser,
    @Query('q') q?: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
    @Query('active') active?: string,
  ) {
    return this.masters.list(entity, user, q, take ? Number(take) : 200, skip ? Number(skip) : 0, active === '1');
  }

  @Get('lookup')
  lookup(@Param('entity') entity: string, @CurrentUser() user: SessionUser, @Query('q') q?: string) {
    return this.masters.lookup(entity, user, q);
  }

  @Get(':id')
  get(@Param('entity') entity: string, @Param('id', ParseIntPipe) id: number, @CurrentUser() user: SessionUser) {
    return this.masters.get(entity, user, id);
  }

  @Post()
  create(@Param('entity') entity: string, @Body() body: Record<string, unknown>, @CurrentUser() user: SessionUser) {
    return this.masters.create(entity, user, body ?? {});
  }

  @Put(':id')
  update(
    @Param('entity') entity: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: SessionUser,
  ) {
    return this.masters.update(entity, user, id, body ?? {});
  }

  @Delete(':id')
  remove(@Param('entity') entity: string, @Param('id', ParseIntPipe) id: number, @CurrentUser() user: SessionUser) {
    return this.masters.remove(entity, user, id);
  }
}
