import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import {
  AuthGuard,
  CurrentUser,
  Roles,
  RolesGuard,
  type AuthenticatedUser,
} from '../../common/auth';
import { ResultsService } from './results.service';

/**
 * Endpoint rekap hasil & monitoring kelas (#47) — sub-rute `/api/classes/:id`.
 *
 * Sejajar dengan sub-rute kelas lain (`materials`, `assignments`, `students`),
 * tetapi hanya baca: modul hasil tidak menulis apa pun.
 *
 * - `GET /api/classes/:id/results` — pengajar pemilik kelas atau admin: rekap
 *   hasil tiap peserta (status tiap tugas, nilai, tryout).
 * - `GET /api/classes/:id/monitoring` — pengajar pemilik kelas atau admin:
 *   siapa yang belum mengumpulkan tugas apa.
 *
 * `@Roles('teacher', 'admin')` menolak peserta 403 di guard; layanan menolak
 * pengajar kelas lain 403 dengan memeriksa `classes.teacher_id`, dan kelas
 * yang tidak ada 404.
 */
@Controller('classes')
@UseGuards(AuthGuard, RolesGuard)
export class ClassResultsController {
  constructor(private readonly resultsService: ResultsService) {}

  // GET /api/classes/:id/results — rekap hasil kelas.
  @Roles('teacher', 'admin')
  @Get(':id/results')
  async classResults(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.resultsService.classResults(id, user);
    return { status: 'success', data: row };
  }

  // GET /api/classes/:id/monitoring — siapa yang belum mengumpulkan.
  @Roles('teacher', 'admin')
  @Get(':id/monitoring')
  async classMonitoring(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.resultsService.classMonitoring(id, user);
    return { status: 'success', data: row };
  }
}
