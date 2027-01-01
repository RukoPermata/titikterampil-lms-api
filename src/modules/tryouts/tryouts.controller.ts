
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, Roles, RolesGuard } from '../../common/auth';

import { TryoutsService } from './tryouts.service';
import { CreateTryoutDto } from './dto/create-tryout.dto';
import { UpdateTryoutDto } from './dto/update-tryout.dto';
import { CreateSubtestDto } from './dto/create-subtest.dto';
import { UpdateSubtestDto } from './dto/update-subtest.dto';

@Controller('tryouts')
@UseGuards(AuthGuard, RolesGuard)
export class TryoutsController {
  constructor(
    private readonly tryoutsService: TryoutsService,
  ) { }

  @Get('status')
  getStatus() {
    return this.tryoutsService.getModuleInfo();
  }

  @Get()
  findAll() {
    return this.tryoutsService.findAll();
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.tryoutsService.findOne(id);
  }

  @Roles('admin')
  @Post()
  create(@Body() dto: CreateTryoutDto) {
    return this.tryoutsService.create(dto);
  }

  // PATCH /api/tryouts/:id/publish
  @Roles('admin')
  @Patch(':id/publish')
  publish(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.tryoutsService.publish(id);
  }

  // PATCH /api/tryouts/:id/unpublish
  @Roles('admin')
  @Patch(':id/unpublish')
  unpublish(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.tryoutsService.unpublish(id);
  }

  @Roles('admin')
  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTryoutDto,
  ) {
    return this.tryoutsService.update(id, dto);
  }

  @Roles('admin')
  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.tryoutsService.remove(id);
  }

  // GET /api/tryouts/:id/subtests
  @Get(':id/subtests')
  findAllSubtests(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.tryoutsService.findAllSubtests(id);
  }

  // POST /api/tryouts/:id/subtests
  @Roles('admin')
  @Post(':id/subtests')
  createSubtest(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateSubtestDto,
  ) {
    return this.tryoutsService.createSubtest(id, dto);
  }

  // PATCH /api/tryouts/:id/subtests/:subtestId
  @Roles('admin')
  @Patch(':id/subtests/:subtestId')
  updateSubtest(
    @Param('id', ParseIntPipe) id: number,
    @Param('subtestId', ParseIntPipe) subtestId: number,
    @Body() dto: UpdateSubtestDto,
  ) {
    return this.tryoutsService.updateSubtest(id, subtestId, dto);
  }

  // DELETE /api/tryouts/:id/subtests/:subtestId
  @Roles('admin')
  @Delete(':id/subtests/:subtestId')
  removeSubtest(
    @Param('id', ParseIntPipe) id: number,
    @Param('subtestId', ParseIntPipe) subtestId: number,
  ) {
    return this.tryoutsService.removeSubtest(id, subtestId);
  }
}
