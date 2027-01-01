import {
  Body,
  Controller,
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
import { AssignmentsService } from './assignments.service';
import { GradeSubmissionDto } from './dto/grade-submission.dto';
import { ListSubmissionsQueryDto } from './dto/list-submissions-query.dto';
import { SubmitAssignmentDto, UpdateSubmissionDto } from './dto/submission.dto';

/**
 * Endpoint tingkat tugas (#45, penilaian #46) — prefix `/api/assignments`.
 *
 * Dipisah dari `ClassAssignmentsController` (prefix `classes`) karena rute ini
 * hanya membawa id tugas: halaman tugas siswa (P12) datang dari daftar tugas
 * kelasnya dan hanya tahu id tugasnya. Layar pengajar (#47) memakai rute yang
 * sama untuk detail tugas.
 *
 * - `GET /api/assignments/:assignmentId` — sesi mana pun.
 * - `GET /api/assignments/:assignmentId/submissions` — pengajar pemilik kelas
 *   tugas atau admin: daftar pengumpulan seluruh peserta; `?graded=false`
 *   hanya yang belum dinilai (antrean penilaian pengajar, #46), `?graded=true`
 *   hanya yang sudah dinilai.
 * - `GET /api/assignments/:assignmentId/submissions/me` — peserta terdaftar:
 *   pengumpulan sendiri (atau `null` bila belum), termasuk nilai & umpan
 *   baliknya (#46) — halaman siswa tidak butuh rute nilai tersendiri.
 * - `POST /api/assignments/:assignmentId/submissions` — peserta terdaftar:
 *   kumpulkan jawaban teks (409 bila sudah pernah).
 * - `PATCH /api/assignments/:assignmentId/submissions/me` — peserta terdaftar:
 *   ganti jawaban (aturan revisi: selama belum lewat tenggat; mengosongkan
 *   nilai yang sudah ada).
 * - `PATCH /api/assignments/:assignmentId/submissions/:submissionId/grade` —
 *   pengajar pemilik kelas atau admin: nilai pengumpulan dengan `{ score,
 *   feedback }` (#46).
 *
 * `@Roles('student')` menolak pengajar/admin di guard untuk rute pengumpulan;
 * `@Roles('teacher', 'admin')` menolak peserta untuk daftar pengumpulan dan
 * penilaian. Layanan memeriksa keanggotaan kelas (`class_enrollments`) dan
 * kepemilikan kelas pada tugas itu.
 */
@Controller('assignments')
@UseGuards(AuthGuard, RolesGuard)
export class AssignmentsController {
  constructor(private readonly assignmentsService: AssignmentsService) {}

  // GET /api/assignments/:assignmentId — detail tugas, sesi mana pun.
  @Get(':assignmentId')
  async findOne(@Param('assignmentId', ParseUUIDPipe) assignmentId: string) {
    const row = await this.assignmentsService.findOne(assignmentId);
    return { status: 'success', data: row };
  }

  // GET /api/assignments/:assignmentId/submissions — daftar pengumpulan
  // pengajar/admin. Pola path-nya lebih dalam daripada `:assignmentId`, jadi
  // tidak bertabrakan dengannya.
  @Roles('teacher', 'admin')
  @Get(':assignmentId/submissions')
  async listSubmissions(
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListSubmissionsQueryDto,
  ) {
    const rows = await this.assignmentsService.listSubmissions(
      assignmentId,
      user,
      query.graded,
    );
    return { status: 'success', data: rows };
  }

  // GET /api/assignments/:assignmentId/submissions/me — pengumpulan sendiri.
  // `me` adalah segmen tetap tiga segmen di bawah `assignments`, jadi tidak
  // tertelan rute mana pun di atas; `data` boleh `null` (belum mengumpulkan).
  @Roles('student')
  @Get(':assignmentId/submissions/me')
  async getMySubmission(
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.assignmentsService.getMySubmission(
      assignmentId,
      user,
    );
    return { status: 'success', data: row };
  }

  // POST /api/assignments/:assignmentId/submissions — peserta terdaftar
  // mengumpulkan jawaban teks: body `{ answer }`.
  @Roles('student')
  @Post(':assignmentId/submissions')
  async submit(
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: SubmitAssignmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.assignmentsService.submit(
      assignmentId,
      dto.answer,
      user,
    );
    return { status: 'success', data: row };
  }

  // PATCH /api/assignments/:assignmentId/submissions/me — ganti jawaban.
  @Roles('student')
  @Patch(':assignmentId/submissions/me')
  async updateMySubmission(
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: UpdateSubmissionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.assignmentsService.updateMySubmission(
      assignmentId,
      dto.answer,
      user,
    );
    return { status: 'success', data: row };
  }

  // PATCH /api/assignments/:assignmentId/submissions/:submissionId/grade —
  // pengajar pemilik kelas atau admin menilai satu pengumpulan (#46):
  // body `{ score, feedback }`. `:submissionId` adalah segmen tetap keempat
  // (`submissions/<uuid>/grade`), jadi tidak tertukar dengan `submissions/me`
  // (tiga segmen) maupun `PATCH .../submissions` yang tidak ada.
  @Roles('teacher', 'admin')
  @Patch(':assignmentId/submissions/:submissionId/grade')
  async gradeSubmission(
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Body() dto: GradeSubmissionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.assignmentsService.gradeSubmission(
      assignmentId,
      submissionId,
      dto,
      user,
    );
    return { status: 'success', data: row };
  }
}
