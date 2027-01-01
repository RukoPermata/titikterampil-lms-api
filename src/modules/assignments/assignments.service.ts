import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { AuthenticatedUser, UserRole } from '../../common/auth';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import {
  assignmentSubmissionsTable,
  assignmentsTable,
  classEnrollmentsTable,
  classesTable,
  usersTable,
  type Assignment,
  type AssignmentSubmission,
  type Class,
} from '../../database/schema';
import {
  ALREADY_SUBMITTED_MESSAGE,
  ASSIGNMENT_DUE_AT_MESSAGE,
  PAST_DUE_MESSAGE,
  isPastDue,
  parseDueAt,
  parseGradedFilter,
  resolveAnswer,
  resolveAssignmentTitle,
  resolveFeedback,
  resolveGradeScore,
  resolveInstructions,
} from './assignment-rules';
import { CreateAssignmentDto } from './dto/create-assignment.dto';
import { UpdateAssignmentDto } from './dto/update-assignment.dto';

/**
 * Pemanggil yang meminta tindakan pada tugas: identitas sesi (`id` dan
 * `role`). `id` dipakai untuk memeriksa kepemilikan kelas
 * (`classes.teacher_id`) dan keanggotaan peserta (`class_enrollments`).
 */
export type AssignmentActor = Pick<AuthenticatedUser, 'id' | 'role'>;

/**
 * Bentuk satu tugas untuk klien (#45). Mengikuti record mock frontend
 * `{ id, classId, title, instructions, dueAt }` ditambah pencatat dan cap
 * waktu.
 */
export type AssignmentView = {
  id: string;
  classId: string;
  title: string;
  instructions: string;
  dueAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Bentuk satu pengumpulan untuk klien (#45, nilai menyusul di #46). Mengikuti
 * kandidat frontend `submitAssignment` (`{ assignmentId, answer }`) ditambah
 * identitas peserta, nama/emailnya dari JOIN `users`, dan cap waktu.
 *
 * Field penilaian (#46) ikut di sini supaya **satu bentuk** melayani ketiga
 * pembaca: daftar pengumpulan pengajar, `GET .../submissions/me` siswa, dan
 * respons `POST`/`PATCH` pengumpulan — halaman tugas siswa (P12) mendapat
 * nilai dan umpan baliknya tanpa rute baru.
 *
 * - `score`: bilangan bulat 0–100, atau `null` = **belum dinilai** (bukan 0 —
 *   nol adalah nilai sah);
 * - `feedback`: teks pengajar, atau `null` (dinilai tanpa komentar, atau belum
 *   dinilai);
 * - `gradedAt`: waktu penilaian terakhir, `null` = belum dinilai;
 * - `gradedBy`: id pengajar penilai, `null` bila belum dinilai atau akunnya
 *   sudah dihapus (`ON DELETE SET NULL`).
 */
export type SubmissionView = {
  id: string;
  assignmentId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  answer: string;
  submittedAt: Date;
  updatedAt: Date;
  score: number | null;
  feedback: string | null;
  gradedAt: Date | null;
  gradedBy: string | null;
};

/** Menyusun baris `assignments` menjadi bentuk respons. */
function toView(row: Assignment): AssignmentView {
  return {
    id: row.id,
    classId: row.classId,
    title: row.title,
    instructions: row.instructions,
    dueAt: row.dueAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Menyusun baris `assignment_submissions` + identitas peserta (JOIN `users`)
 * menjadi bentuk respons.
 * @param row Baris pengumpulan beserta `fullname`/`email` peserta.
 */
function toSubmissionView(row: {
  submission: AssignmentSubmission;
  fullname: string;
  email: string;
}): SubmissionView {
  return {
    id: row.submission.id,
    assignmentId: row.submission.assignmentId,
    studentId: row.submission.studentId,
    studentName: row.fullname,
    studentEmail: row.email,
    answer: row.submission.answer,
    submittedAt: row.submission.submittedAt,
    updatedAt: row.submission.updatedAt,
    score: row.submission.score,
    feedback: row.submission.feedback,
    gradedAt: row.submission.gradedAt,
    gradedBy: row.submission.gradedBy,
  };
}

/** Peran yang boleh menulis tugas kelas mana pun (superuser tulis repo ini). */
const ADMIN: UserRole = 'admin';

/**
 * Layanan tugas kelas & pengumpulan peserta (#45) beserta penilaiannya (#46).
 *
 * Dua kelompok rute berbagi modul ini:
 * - sub-rute kelas `/api/classes/:id/assignments` — daftar tugas satu kelas
 *   dan tulis tugas oleh pengajar pemilik kelas atau admin;
 * - rute tugas `/api/assignments/:assignmentId/...` — detail satu tugas,
 *   pengumpulan jawaban peserta, dan penilaian pengumpulan oleh pengajar.
 *
 * Aturan akses (diputuskan di sini, lihat README modul):
 * - **Baca tugas** (`findAll`, `findOne`): sesi mana pun — sama dengan aturan
 *   baca kelas (#42) dan materi (#44).
 * - **Tulis tugas** (`create`, `update`, `remove`): pengajar **pemilik kelas**
 *   (`classes.teacher_id`) atau admin.
 * - **Mengumpulkan** (`submit`, `updateMySubmission`): **peserta yang terdaftar**
 *   di kelas tugas itu (`class_enrollments`, ADR-0004) — bukan sekadar akun
 *   berperan `student`.
 * - **Melihat pengumpulan** (`listSubmissions`): pengajar pemilik kelas atau
 *   admin; peserta melihat pengumpulannya sendiri lewat `getMySubmission`.
 * - **Menilai** (`gradeSubmission`): pengajar pemilik kelas atau admin — aturan
 *   akses yang sama dengan `listSubmissions` (`requireTeacherOfAssignment`).
 */
@Injectable()
export class AssignmentsService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  /** Status kesiapan modul, sama seperti modul lain. */
  getModuleInfo() {
    return {
      module: 'assignments',
      databaseConnected: Boolean(this.db),
    };
  }

  /**
   * Membaca kelas untuk sub-rute tugas, atau 404 bila tidak ada.
   * @param classId Id kelas (uuid).
   * @returns Baris `classes` (dipakai untuk memeriksa `teacherId`).
   */
  private async requireClass(classId: string): Promise<Class> {
    const [kelas] = await this.db
      .select()
      .from(classesTable)
      .where(eq(classesTable.id, classId))
      .limit(1);

    if (!kelas) {
      throw new NotFoundException(
        `Kelas dengan ID ${classId} tidak ditemukan.`,
      );
    }
    return kelas;
  }

  /**
   * Memastikan pemanggil boleh menulis tugas kelas ini: pengajar pemilik
   * kelas atau admin. Kelas yang tidak ada → 404 lebih dulu, supaya pengajar
   * tahu kelasnya sendiri yang salah sebelum aturan kepemilikan bicara.
   *
   * @param classId Id kelas (uuid).
   * @param actor Identitas sesi (`id`, `role`).
   * @returns Kelas yang sudah diperiksa.
   * @throws NotFoundException 404 bila kelas tidak ada.
   * @throws ForbiddenException 403 bila pengajar bukan pemilik kelas.
   */
  private async requireWriteAccess(
    classId: string,
    actor: AssignmentActor,
  ): Promise<Class> {
    const kelas = await this.requireClass(classId);

    if (actor.role !== ADMIN && kelas.teacherId !== actor.id) {
      throw new ForbiddenException(
        'Anda bukan pengajar kelas ini; tugas kelas lain tidak dapat diubah.',
      );
    }
    return kelas;
  }

  /**
   * Membaca satu tugas milik satu kelas, atau 404 bila tidak ada / milik
   * kelas lain. Tugas yang ada tetapi bukan milik kelas di URL dijawab 404
   * (bukan 400): bagi sub-rute kelas ini, tugas itu memang tidak ada.
   *
   * @param classId Id kelas (uuid).
   * @param assignmentId Id tugas (uuid).
   * @returns Baris `assignments`.
   */
  private async requireAssignment(
    classId: string,
    assignmentId: string,
  ): Promise<Assignment> {
    const [tugas] = await this.db
      .select()
      .from(assignmentsTable)
      .where(
        and(
          eq(assignmentsTable.id, assignmentId),
          eq(assignmentsTable.classId, classId),
        ),
      )
      .limit(1);

    if (!tugas) {
      throw new NotFoundException(
        `Tugas dengan ID ${assignmentId} tidak ditemukan.`,
      );
    }
    return tugas;
  }

  /**
   * Membaca satu tugas lewat id-nya saja (rute `/api/assignments/:id`), atau
   * 404 bila tidak ada.
   * @param assignmentId Id tugas (uuid).
   * @returns Baris `assignments`.
   */
  private async requireAssignmentById(
    assignmentId: string,
  ): Promise<Assignment> {
    const [tugas] = await this.db
      .select()
      .from(assignmentsTable)
      .where(eq(assignmentsTable.id, assignmentId))
      .limit(1);

    if (!tugas) {
      throw new NotFoundException(
        `Tugas dengan ID ${assignmentId} tidak ditemukan.`,
      );
    }
    return tugas;
  }

  /**
   * Memastikan peserta terdaftar di kelas tugas ini (`class_enrollments`,
   * ADR-0004). Keanggotaan hanya dari tabel itu — jenjang/tingkat profil yang
   * cocok tidak membuat peserta menjadi anggota.
   *
   * @param classId Id kelas tugas.
   * @param studentId Id peserta dari sesi.
   * @throws ForbiddenException 403 bila peserta belum terdaftar di kelas ini.
   */
  private async requireEnrollment(
    classId: string,
    studentId: string,
  ): Promise<void> {
    const [keanggotaan] = await this.db
      .select({ id: classEnrollmentsTable.id })
      .from(classEnrollmentsTable)
      .where(
        and(
          eq(classEnrollmentsTable.classId, classId),
          eq(classEnrollmentsTable.studentId, studentId),
        ),
      )
      .limit(1);

    if (!keanggotaan) {
      throw new ForbiddenException('Anda belum terdaftar di kelas ini.');
    }
  }

  /**
   * Memastikan pemanggil adalah pengajar pemilik kelas tugas atau admin —
   * untuk rute tingkat tugas (`/api/assignments/:id/submissions`,
   * `.../submissions/:submissionId/grade`) yang tidak membawa id kelas di URL.
   *
   * Pemanggil berperan selain `teacher`/`admin` ditolak lebih dulu, sebelum
   * membaca kelas: rute itu `@Roles('teacher', 'admin')` di controller, dan
   * pemanggilan langsung tanpa HTTP tetap harus ditolak dengan pesan yang sama.
   *
   * @param tugas Tugas yang sudah dibaca.
   * @param actor Identitas sesi.
   * @param tindakan Kata kerja untuk pesan galat (`'melihat'`/`'menilai'`) —
   *   pemanggil tidak boleh mendapat pesan "melihat" saat mencoba menilai.
   * @throws ForbiddenException 403 bila bukan pengajar/admin atau bukan
   *   pengajar kelas ini.
   */
  private async requireTeacherOfAssignment(
    tugas: Assignment,
    actor: AssignmentActor,
    tindakan: 'melihat' | 'menilai' = 'melihat',
  ): Promise<void> {
    if (actor.role !== 'teacher' && actor.role !== ADMIN) {
      throw new ForbiddenException(
        `Hanya pengajar kelas ini yang dapat ${tindakan} pengumpulan tugas.`,
      );
    }
    if (actor.role === ADMIN) return;

    const [kelas] = await this.db
      .select({ teacherId: classesTable.teacherId })
      .from(classesTable)
      .where(eq(classesTable.id, tugas.classId))
      .limit(1);

    if (kelas?.teacherId !== actor.id) {
      throw new ForbiddenException(
        `Anda bukan pengajar kelas ini; pengumpulan tugas kelas lain tidak dapat ${tindakan}.`,
      );
    }
  }

  /**
   * Memastikan pemanggil boleh mengumpulkan jawaban untuk tugas ini: peran
   * `student` dan terdaftar di kelas tugas (ADR-0004). Pengajar dan admin
   * tidak mengumpulkan tugas — bukan peran mereka.
   *
   * @param tugas Tugas yang sudah dibaca.
   * @param actor Identitas sesi.
   * @throws ForbiddenException 403 bila bukan peserta atau belum terdaftar.
   */
  private async requireSubmitter(
    tugas: Assignment,
    actor: AssignmentActor,
  ): Promise<void> {
    if (actor.role !== 'student') {
      throw new ForbiddenException(
        'Hanya peserta yang dapat mengumpulkan tugas.',
      );
    }
    await this.requireEnrollment(tugas.classId, actor.id);
  }

  /**
   * Menolak pengumpulan bila tenggat tugas sudah lewat (400). Tenggat `null`
   * berarti tugas tanpa tenggat — tidak pernah lewat.
   *
   * @param tugas Tugas yang sudah dibaca.
   * @param now Waktu sekarang (disuntikkan untuk pengujian).
   * @throws BadRequestException 400 `Tenggat tugas sudah lewat.`
   */
  private assertBeforeDue(tugas: Assignment, now: Date): void {
    if (isPastDue(tugas.dueAt, now)) {
      throw new BadRequestException(PAST_DUE_MESSAGE);
    }
  }

  /**
   * Daftar tugas satu kelas, terurut tenggat menaik (tugas tanpa tenggat
   * paling akhir) lalu `createdAt` (dan `id` sebagai pemutus terakhir — dua
   * tugas ber-`createdAt` sama tidak bertukar tempat antar-panggilan).
   *
   * Kelas yang tidak ada → 404. Aturan baca: sesi mana pun.
   *
   * Belum ada `submissionCount`: monitoring pengumpulan milik tiket #47 dan
   * daftar pengumpulan pengajar ada di `GET /api/assignments/:id/submissions`.
   *
   * @param classId Id kelas (uuid).
   * @returns Daftar tugas kelas, terurut.
   */
  async findAll(classId: string): Promise<AssignmentView[]> {
    await this.requireClass(classId);

    const rows = await this.db
      .select()
      .from(assignmentsTable)
      .where(eq(assignmentsTable.classId, classId))
      .orderBy(
        // `NULLS LAST` (bawaan `ASC` Postgres): tugas tanpa tenggat paling akhir.
        asc(assignmentsTable.dueAt),
        asc(assignmentsTable.createdAt),
        asc(assignmentsTable.id),
      );

    return rows.map(toView);
  }

  /**
   * Detail satu tugas lewat id-nya saja — dipakai halaman tugas peserta (P12)
   * yang hanya membawa id tugas. Aturan baca: sesi mana pun.
   *
   * @param assignmentId Id tugas (uuid).
   * @returns Tugas, atau 404 bila tidak ada.
   */
  async findOne(assignmentId: string): Promise<AssignmentView> {
    return toView(await this.requireAssignmentById(assignmentId));
  }

  /**
   * Membuat satu tugas kelas (#45): judul, petunjuk, tenggat opsional.
   *
   * - `title` di-trim, 3–255 karakter; `instructions` di-trim, wajib berisi.
   * - `dueAt` opsional: `null`/tidak dikirim = tugas tanpa tenggat; bila
   *   dikirim harus tanggal-waktu ISO 8601 dengan zona waktu (bukan tanggal
   *   saja — jam berapa tenggatnya harus jelas).
   * - `createdBy` = id sesi yang membuat (`@CurrentUser()`), bukan body.
   *
   * @param classId Id kelas (uuid).
   * @param dto Judul, petunjuk, tenggat opsional.
   * @param actor Identitas sesi (pengajar pemilik atau admin).
   * @returns Tugas yang baru dibuat.
   */
  async create(
    classId: string,
    dto: CreateAssignmentDto,
    actor: AssignmentActor,
  ): Promise<AssignmentView> {
    await this.requireWriteAccess(classId, actor);

    const title = resolveAssignmentTitle(dto.title);
    const instructions = resolveInstructions(dto.instructions);
    const dueAt = this.resolveDueAt(dto.dueAt);

    const [created] = await this.db
      .insert(assignmentsTable)
      .values({
        classId,
        title,
        instructions,
        dueAt,
        createdBy: actor.id,
      })
      .returning();

    if (!created) {
      // Kelas sudah diperiksa `requireWriteAccess`; INSERT tanpa baris hanya
      // mungkin karena kegagalan basis data (mis. kelas terhapus bersamaan).
      throw new InternalServerErrorException('Gagal menyimpan tugas.');
    }
    return toView(created);
  }

  /**
   * Mengubah sebagian satu tugas kelas: judul, petunjuk, dan/atau tenggat.
   *
   * `dueAt: null` menghapus tenggat (tugas menjadi tanpa tenggat); `dueAt` yang
   * tidak dikirim membiarkan tenggat tersimpan apa adanya. Tenggat baru harus
   * tetap ISO 8601 dengan zona waktu. Memindahkan tenggat ke masa depan adalah
   * cara memberi perpanjangan — pengumpulan yang sudah tercatat tidak dihapus.
   *
   * @param classId Id kelas (uuid).
   * @param assignmentId Id tugas (uuid).
   * @param dto Perubahan sebagian.
   * @param actor Identitas sesi (pengajar pemilik atau admin).
   * @returns Tugas setelah perubahan.
   */
  async update(
    classId: string,
    assignmentId: string,
    dto: UpdateAssignmentDto,
    actor: AssignmentActor,
  ): Promise<AssignmentView> {
    await this.requireWriteAccess(classId, actor);
    const existing = await this.requireAssignment(classId, assignmentId);

    const title =
      dto.title !== undefined
        ? resolveAssignmentTitle(dto.title)
        : existing.title;
    const instructions =
      dto.instructions !== undefined
        ? resolveInstructions(dto.instructions)
        : existing.instructions;
    const dueAt =
      dto.dueAt === undefined
        ? existing.dueAt
        : dto.dueAt === null
          ? null
          : this.requireDueAt(dto.dueAt);

    const [updated] = await this.db
      .update(assignmentsTable)
      .set({ title, instructions, dueAt, updatedAt: new Date() })
      // Disaring juga oleh `classId` meski `requireAssignment` sudah memeriksa
      // pasangannya — tulis tidak boleh bergantung pada satu pembacaan awal.
      .where(
        and(
          eq(assignmentsTable.id, assignmentId),
          eq(assignmentsTable.classId, classId),
        ),
      )
      .returning();

    if (!updated) {
      throw new NotFoundException(
        `Tugas dengan ID ${assignmentId} tidak ditemukan.`,
      );
    }
    return toView(updated);
  }

  /**
   * Menghapus satu tugas beserta seluruh pengumpulannya (`ON DELETE CASCADE`).
   * Bentuk respons mengikuti `materials`/`classes`: `{ message, data }` dengan
   * tugas yang dihapus.
   *
   * @param classId Id kelas (uuid).
   * @param assignmentId Id tugas (uuid).
   * @param actor Identitas sesi (pengajar pemilik atau admin).
   */
  async remove(classId: string, assignmentId: string, actor: AssignmentActor) {
    await this.requireWriteAccess(classId, actor);
    const existing = await this.requireAssignment(classId, assignmentId);

    await this.db
      .delete(assignmentsTable)
      .where(
        and(
          eq(assignmentsTable.id, assignmentId),
          eq(assignmentsTable.classId, classId),
        ),
      );

    return {
      message: 'Tugas berhasil dihapus',
      data: toView(existing),
    };
  }

  /**
   * Daftar pengumpulan satu tugas untuk pengajar pemilik kelas atau admin,
   * terurut nama peserta lalu `submittedAt` (dan `id` sebagai pemutus
   * terakhir).
   *
   * Penyaring `graded` (#46) opsional: `false` = hanya yang belum dinilai
   * (`score IS NULL`) — itulah antrean penilaian pengajar; `true` = hanya yang
   * sudah dinilai; `null`/tidak dikirim = semuanya. Tanpa penyaring pun klien
   * bisa menyaring sendiri karena tiap baris membawa `score`/`gradedAt`, tetapi
   * penyaring di sini yang menjawab "pengumpulan mana yang menunggu dinilai"
   * tanpa mengunduh seluruh daftar.
   *
   * Aturan akses: pengajar pemilik kelas tugas atau admin — diperiksa
   * `requireTeacherOfAssignment`. Peserta **tidak** membaca daftar ini (jawaban
   * peserta lain bukan untuknya) — ia memakai `getMySubmission`.
   *
   * @param assignmentId Id tugas (uuid).
   * @param actor Identitas sesi.
   * @param graded `true`/`false` untuk menyaring status penilaian, `null` = tanpa penyaring.
   * @returns Daftar pengumpulan tugas, terurut nama.
   */
  async listSubmissions(
    assignmentId: string,
    actor: AssignmentActor,
    graded: unknown = null,
  ): Promise<SubmissionView[]> {
    const tugas = await this.requireAssignmentById(assignmentId);
    await this.requireTeacherOfAssignment(tugas, actor);

    const penyaring = parseGradedFilter(graded);
    const kondisi = [eq(assignmentSubmissionsTable.assignmentId, assignmentId)];
    if (penyaring === true) {
      kondisi.push(isNotNull(assignmentSubmissionsTable.score));
    } else if (penyaring === false) {
      kondisi.push(isNull(assignmentSubmissionsTable.score));
    }

    const rows = await this.db
      .select({
        submission: assignmentSubmissionsTable,
        fullname: usersTable.fullname,
        email: usersTable.email,
      })
      .from(assignmentSubmissionsTable)
      .innerJoin(
        usersTable,
        eq(assignmentSubmissionsTable.studentId, usersTable.id),
      )
      .where(and(...kondisi))
      .orderBy(
        asc(usersTable.fullname),
        asc(assignmentSubmissionsTable.submittedAt),
        asc(assignmentSubmissionsTable.id),
      );

    return rows.map(toSubmissionView);
  }

  /**
   * Pengumpulan milik pemanggil sendiri untuk satu tugas, atau `null` bila
   * belum mengumpulkan.
   *
   * Mengembalikan `null` (200 `{ status: 'success', data: null }`), bukan 404:
   * "belum mengumpulkan" adalah keadaan **normal** halaman tugas siswa (P12),
   * bukan sumber daya yang hilang — 404 akan memaksa layar membedakan
   * "tugas tidak ada" dari "belum mengumpulkan" lewat kode galat.
   *
   * Hanya peserta yang boleh memakai "me": pengajar/admin ditolak 403 (mereka
   * tidak mengumpulkan; daftar pengumpulan ada di `listSubmissions`), begitu
   * juga peserta yang belum terdaftar di kelas tugas itu.
   *
   * @param assignmentId Id tugas (uuid).
   * @param actor Identitas sesi (peserta terdaftar).
   * @returns Pengumpulan sendiri, atau `null` bila belum ada.
   */
  async getMySubmission(
    assignmentId: string,
    actor: AssignmentActor,
  ): Promise<SubmissionView | null> {
    const tugas = await this.requireAssignmentById(assignmentId);
    await this.requireSubmitter(tugas, actor);

    const [row] = await this.db
      .select({
        submission: assignmentSubmissionsTable,
        fullname: usersTable.fullname,
        email: usersTable.email,
      })
      .from(assignmentSubmissionsTable)
      .innerJoin(
        usersTable,
        eq(assignmentSubmissionsTable.studentId, usersTable.id),
      )
      .where(
        and(
          eq(assignmentSubmissionsTable.assignmentId, assignmentId),
          eq(assignmentSubmissionsTable.studentId, actor.id),
        ),
      )
      .limit(1);

    return row ? toSubmissionView(row) : null;
  }

  /**
   * Mengumpulkan jawaban teks untuk satu tugas (#45) — `POST
   * /api/assignments/:assignmentId/submissions`.
   *
   * Urutan pemeriksaan (semua sebelum menulis apa pun):
   * 1. tugas ada → 404;
   * 2. pemanggil berperan `student` dan terdaftar di kelas tugas →
   *    403 `Hanya peserta yang dapat mengumpulkan tugas.` /
   *    `Anda belum terdaftar di kelas ini.`;
   * 3. belum lewat tenggat → 400 `Tenggat tugas sudah lewat.`;
   * 4. jawaban berisi (di-trim, 1–10000 karakter) → 400;
   * 5. belum pernah mengumpulkan tugas ini → 409 `Anda sudah mengumpulkan tugas
   *    ini; gunakan ubah jawaban.` (indeks unik `(assignment_id, student_id)`
   *    adalah batasannya — satu peserta satu pengumpulan per tugas).
   *
   * @param assignmentId Id tugas (uuid).
   * @param answer Jawaban teks mentah peserta.
   * @param actor Identitas sesi (peserta terdaftar).
   * @param now Waktu sekarang (disuntikkan untuk pengujian tenggat).
   * @returns Pengumpulan yang baru dibuat.
   */
  async submit(
    assignmentId: string,
    answer: unknown,
    actor: AssignmentActor,
    now: Date = new Date(),
  ): Promise<SubmissionView> {
    const tugas = await this.requireAssignmentById(assignmentId);
    await this.requireSubmitter(tugas, actor);
    this.assertBeforeDue(tugas, now);

    const teks = resolveAnswer(answer);
    const [created] = await this.db
      .insert(assignmentSubmissionsTable)
      .values({
        assignmentId,
        studentId: actor.id,
        answer: teks,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      throw new ConflictException(ALREADY_SUBMITTED_MESSAGE);
    }
    return this.requireSubmissionView(assignmentId, actor.id);
  }

  /**
   * Mengubah jawaban yang sudah dikumpulkan (#45) — `PATCH
   * /api/assignments/:assignmentId/submissions/me`. **Aturan revisi**:
   * satu pengumpulan per tugas, jawaban boleh diganti selama tugas belum
   * lewat tenggat; setelah tenggat, pengumpulan maupun perubahan ditolak 400
   * `Tenggat tugas sudah lewat.` (pengajar dapat memberi perpanjangan lewat
   * `PATCH` tenggat tugas).
   *
   * **Revisi mengosongkan nilai (#46)**: bila pengumpulan sudah dinilai lalu
   * jawabannya diganti, `score`, `feedback`, `graded_at`, dan `graded_by`
   * dikembalikan ke `null` — pengajar menilai **teks yang lain**, jadi nilai
   * lama tidak berlaku lagi dan pengumpulan itu muncul kembali di antrean
   * "belum dinilai" (`GET .../submissions?graded=false`) untuk dinilai ulang.
   * Mempertahankan nilai lama akan membuat siswa melihat nilai untuk jawaban
   * yang sudah tidak ada. Nilai yang dikosongkan tidak bisa dipulihkan siswa —
   * hanya pengajar yang bisa menilai lagi.
   *
   * `submittedAt` (kapan pertama kali dikumpulkan) tidak berubah; yang
   * bergerak `updatedAt`.
   *
   * @param assignmentId Id tugas (uuid).
   * @param answer Jawaban teks mentah peserta.
   * @param actor Identitas sesi (peserta terdaftar).
   * @param now Waktu sekarang (disuntikkan untuk pengujian tenggat).
   * @throws NotFoundException 404 bila belum ada pengumpulan untuk diubah.
   * @returns Pengumpulan setelah perubahan.
   */
  async updateMySubmission(
    assignmentId: string,
    answer: unknown,
    actor: AssignmentActor,
    now: Date = new Date(),
  ): Promise<SubmissionView> {
    const tugas = await this.requireAssignmentById(assignmentId);
    await this.requireSubmitter(tugas, actor);
    this.assertBeforeDue(tugas, now);

    const teks = resolveAnswer(answer);
    // Baca jawaban lama dulu: pengiriman ulang teks yang **sama persis** adalah
    // no-op, jadi nilai pengajar tidak boleh ikut terhapus (hanya teks yang
    // benar-benar berubah yang membatalkan penilaian, #46).
    const [existing] = await this.db
      .select({ answer: assignmentSubmissionsTable.answer })
      .from(assignmentSubmissionsTable)
      .where(
        and(
          eq(assignmentSubmissionsTable.assignmentId, assignmentId),
          eq(assignmentSubmissionsTable.studentId, actor.id),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundException('Belum ada pengumpulan untuk diubah.');
    }
    const berubah = existing.answer !== teks;
    const [updated] = await this.db
      .update(assignmentSubmissionsTable)
      .set({
        answer: teks,
        updatedAt: now,
        ...(berubah
          ? {
              // Revisi jawaban = penilaian lama tidak berlaku lagi (#46).
              score: null,
              feedback: null,
              gradedAt: null,
              gradedBy: null,
            }
          : {}),
      })
      .where(
        and(
          eq(assignmentSubmissionsTable.assignmentId, assignmentId),
          eq(assignmentSubmissionsTable.studentId, actor.id),
        ),
      )
      .returning();

    if (!updated) {
      throw new NotFoundException('Belum ada pengumpulan untuk diubah.');
    }
    return this.requireSubmissionView(assignmentId, actor.id);
  }

  /**
   * Menilai satu pengumpulan tugas (#46) — `PATCH
   * /api/assignments/:assignmentId/submissions/:submissionId/grade`.
   *
   * Urutan pemeriksaan (semua sebelum menulis apa pun):
   * 1. tugas ada → 404 `Tugas dengan ID ... tidak ditemukan.`;
   * 2. pengajar pemilik kelas tugas atau admin → 403 (peserta 403 di guard
   *    `@Roles('teacher', 'admin')`, pengajar kelas lain 403 di
   *    `requireTeacherOfAssignment`);
   * 3. nilai bilangan bulat 0–100 → 400 `Nilai tugas harus bilangan bulat 0–100.`;
   * 4. umpan balik teks ≤ 2000 karakter (boleh kosong → `null`) → 400;
   * 5. pengumpulan milik **tugas ini** ada → 404 `Pengumpulan dengan ID ...
   *    tidak ditemukan.` (id pengumpulan tugas lain juga 404 — bagi rute ini
   *    pengumpulan itu memang tidak ada, sama seperti tugas milik kelas lain).
   *
   * **Menilai ulang menimpa nilai lama** (`PATCH` kedua pada pengumpulan yang
   * sama): `score`/`feedback` diganti, `graded_at` = sekarang, `graded_by` =
   * penilai yang sekarang. Tidak ada riwayat nilai — tiket #46 meminta satu
   * nilai dan satu umpan balik per pengumpulan.
   *
   * Menilai tidak memeriksa tenggat: pengajar boleh menilai kapan pun, sebelum
   * maupun sesudah tenggat (jawaban bisa direvisi sebelum tenggat — lihat
   * `updateMySubmission` — dan pengajar menilai jawaban yang berlaku saat ini).
   *
   * @param assignmentId Id tugas (uuid).
   * @param submissionId Id pengumpulan (uuid) — harus milik tugas ini.
   * @param dto `{ score, feedback }` mentah dari body.
   * @param actor Identitas sesi (pengajar pemilik kelas atau admin).
   * @param now Waktu sekarang (disuntikkan untuk pengujian `graded_at`).
   * @returns Pengumpulan setelah dinilai (bentuk sama dengan `listSubmissions`).
   */
  async gradeSubmission(
    assignmentId: string,
    submissionId: string,
    dto: { score?: unknown; feedback?: unknown },
    actor: AssignmentActor,
    now: Date = new Date(),
  ): Promise<SubmissionView> {
    const tugas = await this.requireAssignmentById(assignmentId);
    await this.requireTeacherOfAssignment(tugas, actor, 'menilai');

    const score = resolveGradeScore(dto.score);
    const feedback = resolveFeedback(dto.feedback);

    const [updated] = await this.db
      .update(assignmentSubmissionsTable)
      .set({
        score,
        feedback,
        gradedAt: now,
        gradedBy: actor.id,
        updatedAt: now,
      })
      // Disaring oleh tugas **dan** id pengumpulan: pengumpulan tugas lain
      // tidak boleh ternilai lewat URL tugas ini.
      .where(
        and(
          eq(assignmentSubmissionsTable.id, submissionId),
          eq(assignmentSubmissionsTable.assignmentId, assignmentId),
        ),
      )
      .returning();

    if (!updated) {
      throw new NotFoundException(
        `Pengumpulan dengan ID ${submissionId} tidak ditemukan.`,
      );
    }
    return this.requireSubmissionViewById(submissionId);
  }

  /**
   * Membaca ulang satu pengumpulan (dengan nama/email peserta) berdasarkan
   * id pengumpulannya — dipakai `gradeSubmission` supaya responsnya sama
   * bentuknya dengan daftar pengumpulan.
   * @param submissionId Id pengumpulan.
   * @throws InternalServerErrorException 500 bila baris hilang setelah ditulis.
   */
  private async requireSubmissionViewById(
    submissionId: string,
  ): Promise<SubmissionView> {
    const [row] = await this.db
      .select({
        submission: assignmentSubmissionsTable,
        fullname: usersTable.fullname,
        email: usersTable.email,
      })
      .from(assignmentSubmissionsTable)
      .innerJoin(
        usersTable,
        eq(assignmentSubmissionsTable.studentId, usersTable.id),
      )
      .where(eq(assignmentSubmissionsTable.id, submissionId))
      .limit(1);

    if (!row) {
      // Baru saja ditulis; tidak ditemukan hanya mungkin karena kegagalan
      // basis data (mis. peserta terhapus bersamaan).
      throw new InternalServerErrorException('Gagal menyimpan pengumpulan.');
    }
    return toSubmissionView(row);
  }

  /**
   * Membaca ulang satu pengumpulan (dengan nama/email peserta) setelah
   * ditulis, supaya jawaban `submit`/`updateMySubmission` sama bentuknya
   * dengan `getMySubmission` dan `listSubmissions`.
   * @param assignmentId Id tugas.
   * @param studentId Id peserta.
   */
  private async requireSubmissionView(
    assignmentId: string,
    studentId: string,
  ): Promise<SubmissionView> {
    const [row] = await this.db
      .select({
        submission: assignmentSubmissionsTable,
        fullname: usersTable.fullname,
        email: usersTable.email,
      })
      .from(assignmentSubmissionsTable)
      .innerJoin(
        usersTable,
        eq(assignmentSubmissionsTable.studentId, usersTable.id),
      )
      .where(
        and(
          eq(assignmentSubmissionsTable.assignmentId, assignmentId),
          eq(assignmentSubmissionsTable.studentId, studentId),
        ),
      )
      .limit(1);

    if (!row) {
      // Baru saja ditulis; tidak ditemukan hanya mungkin karena kegagalan
      // basis data (mis. peserta terhapus bersamaan).
      throw new InternalServerErrorException('Gagal menyimpan pengumpulan.');
    }
    return toSubmissionView(row);
  }

  /**
   * Menormalkan `dueAt` buatan klien untuk `create`: `null`/tidak dikirim →
   * tanpa tenggat; teks → `Date` ISO 8601.
   * @param dueAt Nilai mentah (`dueAt` dari DTO).
   * @returns `Date` tenggat atau `null`.
   * @throws BadRequestException 400 bila teks bukan tanggal-waktu ISO 8601.
   */
  private resolveDueAt(dueAt: unknown): Date | null {
    if (dueAt === undefined || dueAt === null) return null;
    return this.requireDueAt(dueAt);
  }

  /**
   * Memeriksa `dueAt` wajib: tanggal-waktu ISO 8601 dengan zona waktu.
   * @param dueAt Nilai mentah `dueAt`.
   * @returns `Date` tenggat.
   * @throws BadRequestException 400 bila bukan tanggal-waktu ISO 8601.
   */
  private requireDueAt(dueAt: unknown): Date {
    const tanggal = parseDueAt(dueAt);
    if (!tanggal) {
      throw new BadRequestException(ASSIGNMENT_DUE_AT_MESSAGE);
    }
    return tanggal;
  }
}
