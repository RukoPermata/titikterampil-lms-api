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
import {
  AuthGuard,
  CurrentUser,
  Roles,
  RolesGuard,
  type AuthenticatedUser,
} from '../../common/auth';
import { ClassesService } from './classes.service';
import { CreateClassDto } from './dto/create-class.dto';
import { EnrollStudentsDto } from './dto/enroll-students.dto';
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
 *
 * Keanggotaan peserta (#43) adalah sub-rute kelas — `/api/classes/:id/students`
 * — karena keanggotaan adalah milik satu kelas: baca dengan sesi mana pun
 * (layar admin dan monitoring pengajar), daftar/lepas hanya admin.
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

  // GET /api/classes/:id/students (#43) — peserta yang terdaftar di kelas ini.
  @Get(':id/students')
  async listStudents(@Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.classesService.listStudents(id);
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

  // POST /api/classes/:id/students (#43) — body `{ studentIds: [uuid, ...] }`.
  // Idempoten: peserta yang sudah terdaftar dihitung `skipped`, bukan 409.
  @Roles('admin')
  @Post(':id/students')
  async enrollStudents(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnrollStudentsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const result = await this.classesService.enrollStudents(
      id,
      dto.studentIds,
      user.id,
    );
    // `status` terakhir supaya field ber-`status` dari hasil layanan tidak
    // pernah menimpa penanda amplop.
    return { ...result, status: 'success' };
  }

  // DELETE /api/classes/:id/students/:studentId (#43) — lepas satu peserta.
  @Roles('admin')
  @Delete(':id/students/:studentId')
  removeStudent(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('studentId', ParseUUIDPipe) studentId: string,
  ) {
    return this.classesService.removeStudent(id, studentId);
  }
}
