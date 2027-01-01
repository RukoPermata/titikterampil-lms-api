import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  AuthGuard,
  CurrentUser,
  Roles,
  RolesGuard,
  type AuthenticatedUser,
} from '../../common/auth';
import { AssignmentsService } from './assignments.service';
import { CreateAssignmentDto } from './dto/create-assignment.dto';
import { UpdateAssignmentDto } from './dto/update-assignment.dto';

/**
 * Endpoint tugas kelas (#45) — sub-rute `/api/classes/:id/assignments`.
 *
 * Prefix-nya `classes` (bukan `assignments`) karena tugas selalu milik satu
 * kelas dan daftar tugas dibaca per kelas — sama seperti materi kelas (#44).
 * Rute tingkat tugas (detail, pengumpulan) ada di `AssignmentsController`
 * dengan prefix `assignments`.
 *
 * - **Baca** (`GET`): sesi mana pun — sama dengan `GET /api/classes/:id`.
 * - **Tulis** (`POST`/`PATCH`/`DELETE`): pengajar pemilik kelas atau admin;
 *   `@Roles('teacher', 'admin')` menolak peserta 403 di guard, lalu layanan
 *   menolak pengajar kelas lain 403 dengan memeriksa `classes.teacher_id`.
 *
 * Bentuk respons mengikuti modul kelas: `{ status: 'success', data }` untuk
 * GET/POST/PATCH, dan `{ message, data }` untuk DELETE.
 */
@Controller('classes')
@UseGuards(AuthGuard, RolesGuard)
export class ClassAssignmentsController {
  constructor(private readonly assignmentsService: AssignmentsService) {}

  // GET /api/classes/:id/assignments — tugas kelas, terurut tenggat.
  @Get(':id/assignments')
  async findAll(@Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.assignmentsService.findAll(id);
    return { status: 'success', data: rows };
  }

  // POST /api/classes/:id/assignments — pengajar pemilik kelas atau admin.
  @Roles('teacher', 'admin')
  @Post(':id/assignments')
  async create(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAssignmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.assignmentsService.create(id, dto, user);
    return { status: 'success', data: row };
  }

  // PATCH /api/classes/:id/assignments/:assignmentId — `dueAt: null` menghapus
  // tenggat; tidak ada endpoint terpisah untuk perpanjangan tenggat.
  @Roles('teacher', 'admin')
  @Patch(':id/assignments/:assignmentId')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: UpdateAssignmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.assignmentsService.update(
      id,
      assignmentId,
      dto,
      user,
    );
    return { status: 'success', data: row };
  }

  // DELETE /api/classes/:id/assignments/:assignmentId — ikut menghapus
  // pengumpulannya (ON DELETE CASCADE).
  @Roles('teacher', 'admin')
  @Delete(':id/assignments/:assignmentId')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.assignmentsService.remove(id, assignmentId, user);
  }
}
