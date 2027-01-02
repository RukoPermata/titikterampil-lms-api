import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  AuthGuard,
  CurrentUser,
  Roles,
  RolesGuard,
  type AuthenticatedUser,
} from '../../common/auth';
import { ResultsService } from './results.service';

/**
 * Endpoint kelas yang diajar pengajar (#47) — prefix `/api/teacher`.
 *
 * `GET /api/teacher/classes` menjawab "pengajar melihat kelas yang diajar":
 * pengajar menerima kelas dengan `classes.teacher_id` = id sesinya, admin
 * menerima semua kelas. Peserta ditolak 403 di guard `@Roles('teacher',
 * 'admin')`. Bentuk respons sama dengan `GET /api/classes` — `{ status:
 * 'success', data: ClassView[] }`.
 */
@Controller('teacher')
@UseGuards(AuthGuard, RolesGuard)
export class TeacherClassesController {
  constructor(private readonly resultsService: ResultsService) {}

  // GET /api/teacher/classes — kelas yang diajar sesi ini.
  @Roles('teacher', 'admin')
  @Get('classes')
  async listTeacherClasses(@CurrentUser() user: AuthenticatedUser) {
    const rows = await this.resultsService.listTeacherClasses(user);
    return { status: 'success', data: rows };
  }
}
