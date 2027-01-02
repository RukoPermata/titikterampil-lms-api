import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { UserRole } from '../../common/auth';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import {
  assignmentSubmissionsTable,
  assignmentsTable,
  cbtAttempts,
} from '../../database/schema';
import { ClassesService, type ClassView } from '../classes/classes.service';
import type { ResultsActor } from './results.types';

/**
 * Status pengumpulan satu peserta untuk satu tugas (#47). Tiga keadaan yang
 * dibedakan layar monitoring:
 * - `belum_mengumpulkan` — tidak ada baris `assignment_submissions` untuk
 *   pasangan (tugas, peserta);
 * - `belum_dinilai` — sudah mengumpulkan, `score` masih `null` (termasuk
 *   pengumpulan yang nilainya dikosongkan oleh revisi jawaban, #46);
 * - `dinilai` — `score` terisi, **0 sah** dan tetap `dinilai`.
 */
export type SubmissionStatus =
  'belum_mengumpulkan' | 'belum_dinilai' | 'dinilai';

/** Satu tugas dilihat dari satu peserta pada rekap hasil kelas. */
export type StudentAssignmentResult = {
  assignmentId: string;
  title: string;
  dueAt: Date | null;
  submitted: boolean;
  submittedAt: Date | null;
  score: number | null;
  gradedAt: Date | null;
  status: SubmissionStatus;
};

/**
 * Rekap satu peserta di satu kelas: identitasnya, status tiap tugas kelas
 * itu (satu entri per tugas, terurut seperti daftar tugas), ringkasan
 * pengumpulannya, dan hasil tryout CBT peserta itu.
 *
 * `averageScore` = rata-rata nilai tugas yang **sudah dinilai** (`score` tak
 * null), `null` bila belum ada satu pun tugas yang dinilai — bukan 0: "belum
 * ada nilai" dan "rata-rata nol" adalah dua keadaan berbeda.
 *
 * `tryouts.submittedAttempts` menghitung percobaan CBT yang sudah
 * dikumpulkan (`submittedAt` tak null) — percobaan yang masih berjalan tidak
 * dihitung; `bestScore` = `max(finalScore)` dari percobaan yang sudah
 * dikumpulkan, `null` bila belum ada. `cbt_attempts.student_id` tidak punya
 * FK ke `users`, jadi angkanya dibaca per `student_id` tanpa JOIN.
 */
export type StudentResultView = {
  studentId: string;
  fullname: string;
  email: string;
  level: string | null;
  grade: string | null;
  levelMismatch: boolean;
  enrolledAt: Date;
  assignments: StudentAssignmentResult[];
  submittedCount: number;
  gradedCount: number;
  averageScore: number | null;
  tryouts: {
    submittedAttempts: number;
    bestScore: number | null;
  };
};

/** Rekap hasil satu kelas: kelasnya, ringkasan angka, tugasnya, dan rekap tiap peserta. */
export type ClassResultsView = {
  class: ClassView;
  assignments: AssignmentResultSummary[];
  summary: ClassResultsSummary;
  students: StudentResultView[];
};

/** Satu tugas pada rekap kelas — ringkasan pengumpulan seluruh peserta. */
export type AssignmentResultSummary = {
  assignmentId: string;
  title: string;
  dueAt: Date | null;
  submittedCount: number;
  gradedCount: number;
  averageScore: number | null;
};

/** Ringkasan satu kelas untuk kartu atas layar monitoring. */
export type ClassResultsSummary = {
  studentCount: number;
  assignmentCount: number;
  submittedCount: number;
  gradedCount: number;
  averageScore: number | null;
};

/** Monitoring satu kelas: per tugas, siapa yang belum mengumpulkan; per peserta, tugas apa yang terlewat. */
export type ClassMonitoringView = {
  class: ClassView;
  assignments: AssignmentMonitoring[];
  students: StudentMonitoring[];
};

/** Satu tugas pada monitoring: peserta yang belum mengumpulkan tugas ini. */
export type AssignmentMonitoring = {
  assignmentId: string;
  title: string;
  dueAt: Date | null;
  submittedCount: number;
  notSubmitted: Array<{ studentId: string; fullname: string; email: string }>;
};

/** Satu peserta pada monitoring: id tugas yang belum dikumpulkannya. */
export type StudentMonitoring = {
  studentId: string;
  fullname: string;
  email: string;
  missingAssignmentIds: string[];
  fullySubmitted: boolean;
};

/** Peran yang boleh menulis data kelas mana pun — superuser repo ini. */
const ADMIN: UserRole = 'admin';

/**
 * Mengubah daftar angka menjadi rata-rata dibulatkan 1 desimal, atau `null`
 * bila daftar kosong.
 * @param values Nilai-nilai yang dirata-ratakan.
 * @returns Rata-rata 1 desimal, atau `null` bila tidak ada nilai.
 */
function average(values: number[]): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  return Math.round((total / values.length) * 10) / 10;
}

/**
 * Layanan rekap hasil & monitoring kelas (#47) — **baca saja**.
 *
 * Tiga bacaan yang menjawab tiket #47 ("pengajar melihat hasil siswa per kelas
 * dari data nyata", "tampilan monitoring menunjukkan siswa yang belum
 * mengumpulkan", "pengajar melihat kelas yang diajar"):
 * - `listTeacherClasses` — kelas yang diajar sesi ini (`GET /api/teacher/classes`);
 * - `classResults` — rekap hasil kelas per peserta (`GET /api/classes/:id/results`);
 * - `classMonitoring` — siapa yang belum mengumpulkan tugas apa (`GET /api/classes/:id/monitoring`).
 *
 * Tidak ada tabel atau kolom baru: seluruhnya dibaca dari `classes`,
 * `class_enrollments`, `assignments`, `assignment_submissions`, `cbt_attempts`,
 * dan `users`/`student_profiles` (lewat `ClassesService.listStudents`, ADR-0004
 * — keanggotaan peserta hanya dari `class_enrollments`).
 *
 * Aturan akses (diputuskan di sini, lihat README modul):
 * - `listTeacherClasses`: pengajar → kelas yang diajar (`classes.teacher_id`);
 *   admin → semua kelas; peran lain ditolak 403.
 * - `classResults`/`classMonitoring`: pengajar **pemilik kelas** atau admin —
 *   sama dengan daftar pengumpulan tugas (#45/#46). Peserta 403 (hasil teman
 *   sekelas bukan untuknya).
 */
@Injectable()
export class ResultsService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    private readonly classesService: ClassesService,
  ) {}

  /**
   * Kelas yang diajar sesi ini, terurut judul (`GET /api/teacher/classes`).
   *
   * - pengajar → hanya kelas dengan `classes.teacher_id` = id sesi (kelas tanpa
   *   pengajar atau kelas pengajar lain tidak ikut);
   * - admin → semua kelas (admin mengelola kelas mana pun);
   * - peran lain → 403 `Hanya pengajar yang dapat melihat daftar kelasnya.`
   *
   * @param actor Identitas sesi (`id`, `role`).
   * @returns Daftar `ClassView` kelas yang boleh dipantau sesi ini.
   */
  async listTeacherClasses(actor: ResultsActor): Promise<ClassView[]> {
    if (actor.role === ADMIN) return this.classesService.findAll({});
    if (actor.role !== 'teacher') {
      throw new ForbiddenException(
        'Hanya pengajar yang dapat melihat daftar kelasnya.',
      );
    }
    return this.classesService.findAll({ teacherId: actor.id });
  }

  /**
   * Rekap hasil satu kelas per peserta dari data nyata: status tiap tugas
   * (belum mengumpulkan / belum dinilai / dinilai), nilai tugas, dan hasil
   * tryout CBT peserta itu.
   *
   * Pengajar kelas lain atau peserta ditolak 403; kelas yang tidak ada 404.
   * Peserta kelas tanpa tugas tetap mendapat rekap tiap peserta dengan
   * `assignments: []` dan `averageScore: null`; kelas tanpa peserta
   * mengembalikan `students: []` dan ringkasan bernilai nol.
   *
   * @param classId Id kelas (uuid).
   * @param actor Identitas sesi (pengajar pemilik kelas atau admin).
   * @returns Rekap hasil kelas.
   */
  async classResults(
    classId: string,
    actor: ResultsActor,
  ): Promise<ClassResultsView> {
    const kelas = await this.requireOwnerClass(classId, actor);
    const { assignments, students, submissions, tryouts } =
      await this.loadClassData(classId);

    // Kunci "tugas|peserta" → baris pengumpulan (indeks unik `(assignment_id, student_id)`).
    const perStudent = new Map<string, (typeof submissions)[number]>();
    for (const row of submissions) {
      perStudent.set(`${row.assignmentId}|${row.studentId}`, row);
    }
    const attemptByStudent = new Map(
      tryouts.map((row) => [row.studentId, row]),
    );

    const views: StudentResultView[] = students.map((siswa) => {
      const hasil: StudentAssignmentResult[] = assignments.map((tugas) => {
        const pengumpulan = perStudent.get(`${tugas.id}|${siswa.studentId}`);
        if (!pengumpulan) {
          return {
            assignmentId: tugas.id,
            title: tugas.title,
            dueAt: tugas.dueAt,
            submitted: false,
            submittedAt: null,
            score: null,
            gradedAt: null,
            status: 'belum_mengumpulkan',
          };
        }
        return {
          assignmentId: tugas.id,
          title: tugas.title,
          dueAt: tugas.dueAt,
          submitted: true,
          submittedAt: pengumpulan.submittedAt,
          score: pengumpulan.score,
          gradedAt: pengumpulan.gradedAt,
          status: pengumpulan.score === null ? 'belum_dinilai' : 'dinilai',
        };
      });

      const dinilai = hasil.filter((item) => item.status === 'dinilai');
      const percobaan = attemptByStudent.get(siswa.studentId);

      return {
        studentId: siswa.studentId,
        fullname: siswa.fullname,
        email: siswa.email,
        level: siswa.level,
        grade: siswa.grade,
        levelMismatch: siswa.levelMismatch,
        enrolledAt: siswa.enrolledAt,
        assignments: hasil,
        submittedCount: hasil.filter((item) => item.submitted).length,
        gradedCount: dinilai.length,
        averageScore: average(
          dinilai
            .map((item) => item.score)
            .filter((s): s is number => s !== null),
        ),
        tryouts: {
          submittedAttempts: percobaan?.submittedAttempts ?? 0,
          bestScore: percobaan?.bestScore ?? null,
        },
      };
    });

    const assignmentSummaries: AssignmentResultSummary[] = assignments.map(
      (tugas) => {
        const milikTugas = submissions.filter(
          (row) => row.assignmentId === tugas.id,
        );
        const nilai = milikTugas
          .map((row) => row.score)
          .filter((s): s is number => s !== null);
        return {
          assignmentId: tugas.id,
          title: tugas.title,
          dueAt: tugas.dueAt,
          submittedCount: milikTugas.length,
          gradedCount: nilai.length,
          averageScore: average(nilai),
        };
      },
    );

    const semuaNilai = submissions
      .map((row) => row.score)
      .filter((s): s is number => s !== null);

    return {
      class: kelas,
      assignments: assignmentSummaries,
      summary: {
        studentCount: students.length,
        assignmentCount: assignments.length,
        submittedCount: submissions.length,
        gradedCount: semuaNilai.length,
        averageScore: average(semuaNilai),
      },
      students: views,
    };
  }

  /**
   * Monitoring pengumpulan satu kelas: untuk tiap tugas, **siapa yang belum
   * mengumpulkan**, dan untuk tiap peserta, id tugas yang terlewat.
   *
   * Peserta yang terdaftar setelah tenggat/after tugas dibuat tidak punya baris
   * pengumpulan untuk tugas itu → terhitung belum mengumpulkan (keanggotaan
   * saat ini, bukan keanggotaan saat tugas dibuat).
   *
   * Pengajar kelas lain atau peserta ditolak 403; kelas yang tidak ada 404.
   *
   * @param classId Id kelas (uuid).
   * @param actor Identitas sesi (pengajar pemilik kelas atau admin).
   * @returns Rekap monitoring kelas.
   */
  async classMonitoring(
    classId: string,
    actor: ResultsActor,
  ): Promise<ClassMonitoringView> {
    const kelas = await this.requireOwnerClass(classId, actor);
    const { assignments, students, submissions } =
      await this.loadClassData(classId);

    const terkumpul = new Set(
      submissions.map((row) => `${row.assignmentId}|${row.studentId}`),
    );

    const assignmentMonitoring: AssignmentMonitoring[] = assignments.map(
      (tugas) => {
        const notSubmitted = students
          .filter((siswa) => !terkumpul.has(`${tugas.id}|${siswa.studentId}`))
          .map((siswa) => ({
            studentId: siswa.studentId,
            fullname: siswa.fullname,
            email: siswa.email,
          }));
        return {
          assignmentId: tugas.id,
          title: tugas.title,
          dueAt: tugas.dueAt,
          submittedCount: students.length - notSubmitted.length,
          notSubmitted,
        };
      },
    );

    const studentMonitoring: StudentMonitoring[] = students.map((siswa) => {
      const missingAssignmentIds = assignments
        .filter((tugas) => !terkumpul.has(`${tugas.id}|${siswa.studentId}`))
        .map((tugas) => tugas.id);
      return {
        studentId: siswa.studentId,
        fullname: siswa.fullname,
        email: siswa.email,
        missingAssignmentIds,
        fullySubmitted: missingAssignmentIds.length === 0,
      };
    });

    return {
      class: kelas,
      assignments: assignmentMonitoring,
      students: studentMonitoring,
    };
  }

  /**
   * Membaca kelas yang boleh dipantau sesi ini: kelas pemilik pengajar atau
   * admin mana pun. Kelas yang tidak ada → 404 lebih dulu (dilempar
   * `ClassesService.findOne`), baru aturan kepemilikan bicara.
   *
   * @param classId Id kelas (uuid).
   * @param actor Identitas sesi.
   * @returns `ClassView` kelas yang sudah diperiksa.
   * @throws ForbiddenException 403 bila peserta atau pengajar kelas lain.
   */
  private async requireOwnerClass(
    classId: string,
    actor: ResultsActor,
  ): Promise<ClassView> {
    const kelas = await this.classesService.findOne(classId);

    if (actor.role === ADMIN) return kelas;
    if (actor.role !== 'teacher' || kelas.teacherId !== actor.id) {
      throw new ForbiddenException(
        'Anda bukan pengajar kelas ini; hasil dan monitoring kelas lain tidak dapat dilihat.',
      );
    }
    return kelas;
  }

  /**
   * Membaca seluruh data mentah satu kelas yang dibutuhkan rekap: tugas
   * (terurut tenggat seperti daftar tugas), peserta terdaftar (terurut nama,
   * lewat `ClassesService.listStudents` — satu-satunya sumber keanggotaan,
   * ADR-0004), pengumpulan tugas-tugas itu, dan agregat tryout
   * peserta-peserta itu.
   *
   * @param classId Id kelas (uuid).
   * @returns Tugas (`id`, `title`, `dueAt`), peserta, baris pengumpulan tugas
   *   kelas ini, dan agregat `cbt_attempts` per peserta yang sudah dikumpulkan
   *   (`submittedAttempts`, `bestScore`).
   */
  private async loadClassData(classId: string) {
    const students = await this.classesService.listStudents(classId);

    const assignments = await this.db
      .select({
        id: assignmentsTable.id,
        title: assignmentsTable.title,
        dueAt: assignmentsTable.dueAt,
      })
      .from(assignmentsTable)
      .where(eq(assignmentsTable.classId, classId))
      .orderBy(
        asc(assignmentsTable.dueAt),
        asc(assignmentsTable.createdAt),
        asc(assignmentsTable.id),
      );

    const tasks = assignments.map((row) => row.id);
    const submissions =
      tasks.length === 0
        ? []
        : await this.db
            .select({
              assignmentId: assignmentSubmissionsTable.assignmentId,
              studentId: assignmentSubmissionsTable.studentId,
              score: assignmentSubmissionsTable.score,
              gradedAt: assignmentSubmissionsTable.gradedAt,
              submittedAt: assignmentSubmissionsTable.submittedAt,
            })
            .from(assignmentSubmissionsTable)
            .where(inArray(assignmentSubmissionsTable.assignmentId, tasks));

    const ids = students.map((siswa) => siswa.studentId);
    const tryouts =
      ids.length === 0
        ? []
        : await this.db
            .select({
              studentId: cbtAttempts.studentId,
              submittedAttempts: sql<number>`count(*)::int`,
              bestScore: sql<
                number | null
              >`max(${cbtAttempts.finalScore})::int`,
            })
            .from(cbtAttempts)
            .where(
              and(
                inArray(cbtAttempts.studentId, ids),
                isNotNull(cbtAttempts.submittedAt),
              ),
            )
            .groupBy(cbtAttempts.studentId);

    return { assignments, students, submissions, tryouts };
  }
}
