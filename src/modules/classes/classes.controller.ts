import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, Roles, RolesGuard } from '../../common/auth';
import { ClassesService } from './classes.service';
import { CreateClassDto } from './dto/create-class.dto';
import { QueryClassesDto } from './dto/query-classes.dto';
import { UpdateClassDto } from './dto/update-class.dto';

/**
 * Endpoint manajemen kelas (#42).
 *
 * - Baca: siapa pun yang bersesi (`GET /api/classes`, `GET /api/classes/:id`,
 *   `GET /api/classes/status`) — layar admin memakainya, dan modul kelas
 *   pengajar (#47) akan memakainya dengan filter `teacherId`.
 * - Tulis: admin saja — membuat, mengubah, menghapus kelas, dan menugaskan
 *   pengajar (cukup `PATCH /api/classes/:id` dengan `teacherId`; tidak ada
 *   endpoint terpisah untuk penugasan pengajar karena "edit kelas" sudah
 *   mencakupnya).
 *
 * Bentuk respons seragam untuk semua endpoint: envelope `{ status:
 * 'success', data }`, dan untuk `DELETE` ditambah `message` (`{ message,
 * data }`, sama seperti `tryouts` dan `vouchers`).
 */
@Controller('classes')
@UseGuards(AuthGuard, RolesGuard)
export class ClassesController {
  constructor(private readonly classesService: ClassesService) {}

  // GET /api/classes/status
  @Get('status')
  getStatus() {
    return this.classesService.getModuleInfo();
  }

  // GET /api/classes?level=SMA&grade=12&teacherId=...&q=matematika
  @Get()
  async findAll(@Query() query: QueryClassesDto) {
    const rows = await this.classesService.findAll(query);
    return { status: 'success', data: rows };
  }

  // GET /api/classes/:id
  @Get(':id')
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const row = await this.classesService.findOne(id);
    return { status: 'success', data: row };
  }

  // POST /api/classes
  @Roles('admin')
  @Post()
  async create(@Body() dto: CreateClassDto) {
    const row = await this.classesService.create(dto);
    return { status: 'success', data: row };
  }

  // PATCH /api/classes/:id — termasuk menugaskan pengajar lewat `teacherId`
  // (`null` melepas pengajar dari kelas).
  @Roles('admin')
  @Patch(':id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClassDto,
  ) {
    const row = await this.classesService.update(id, dto);
    return { status: 'success', data: row };
  }

  // DELETE /api/classes/:id
  @Roles('admin')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.classesService.remove(id);
  }
}
