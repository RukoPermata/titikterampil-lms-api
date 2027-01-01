import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { asc, eq, inArray } from 'drizzle-orm';
import { matchStudentToClass } from '../../common/grades';
import {
  questionSubtestsTable,
  questionsTable,
  studentProfilesTable,
  tryoutSubtestsTable,
  tryoutsTable,
} from '../../database/schema';
import type { Exam, Question } from './exam';
import type { LoadAuthorizedExam, Student, Tx } from './cbt.service';
import { assertPackageAccess } from '../payments/entitlement';

/** Hanya paket terbit yang boleh diujikan peserta; draf dan arsip tidak terlihat. */
const PUBLISHED = 'published';

/**
 * Tipe soal yang dikenal mesin ujian. Kosakatanya sama persis dengan bank soal
 * sejak #36, jadi nilai tipe diteruskan apa adanya tanpa pemetaan; tipe lain
 * (mis. `short_answer` dari mesin ujian lama) menjadi `null` supaya paket
 * ditolak sebagai belum siap diujikan, bukan salah nilai.
 */
function examType(type: string): Question['type'] | null {
  switch (type) {
    case 'multiple_choice':
    case 'multiple_select':
    case 'true_false':
    case 'essay':
      return type;
    default:
      return null;
  }
}

/** Baris soal bank yang sudah dibaca. */
type QuestionRow = {
  type: string;
  prompt: string;
  options: string[] | null;
  correctIndex: number | null;
  correctIndices: number[] | null;
  weight: number;
  explanation: string | null;
};

/**
 * Menyusun satu soal snapshot dari baris bank soal, atau `null` bila bobot atau
 * kunci tidak sah — `validateExam` lalu menolak paket sebagai belum siap.
 */
function toExamQuestion(row: QuestionRow): Question | null {
  if (!Number.isFinite(row.weight) || row.weight <= 0) return null;
  const base = {
    prompt: row.prompt,
    weight: row.weight,
    ...(row.explanation ? { explanation: row.explanation } : {}),
  };
  const type = examType(row.type);
  switch (type) {
    case 'multiple_choice':
    case 'true_false': {
      const options =
        row.options ?? (type === 'true_false' ? ['Benar', 'Salah'] : null);
      if (!options?.length || row.correctIndex === null) return null;
      if (type === 'true_false' && options.length !== 2) return null;
      return { ...base, type, options, correctIndex: row.correctIndex };
    }
    case 'multiple_select': {
      if (!row.options?.length || !row.correctIndices?.length) return null;
      return {
        ...base,
        type,
        options: row.options,
        correctIndices: row.correctIndices,
      };
    }
    case 'essay':
      return { ...base, type: 'essay' };
    default:
      return null;
  }
}

/**
 * Penyedia paket ujian untuk modul CBT (`CBT_PACKAGE_ACCESS`).
 *
 * Batas integrasi di `cbt.service.ts` menyerahkan pemeriksaan publikasi, jenjang
 * dan hak akses kepada penyedia. Seluruh query berjalan di transaksi percobaan
 * (`tx`) yang diberikan pemanggil, tanpa akses ke `DRIZZLE_DB` sendiri, supaya
 * snapshot yang dibaca konsisten dengan cek kuota dan INSERT yang menyusul.
 * Kunci jawaban ikut di snapshot; `CbtService.view()` yang menyaringnya sebelum
 * sampai ke browser.
 */
export class CbtPackageProvider {
  async loadAuthorizedExam(
    student: Student,
    tryoutId: number,
    tx: Tx,
  ): Promise<{ exam: Exam; maxAttempts: number | null }> {
    const [tryout] = await tx
      .select()
      .from(tryoutsTable)
      .where(eq(tryoutsTable.id, tryoutId))
      .limit(1);
    if (!tryout) throw new NotFoundException('Paket ujian tidak ditemukan.');
    // Draf dan arsip dijawab sama dengan paket yang tidak ada: peserta tidak
    // perlu tahu paket apa yang belum terbit.
    if (tryout.status !== PUBLISHED)
      throw new NotFoundException('Paket ujian tidak ditemukan.');

    // Kelas siswa ada di profil; `student` dari sesi hanya membawa jenjang.
    const [profile] = await tx
      .select({ grade: studentProfilesTable.grade })
      .from(studentProfilesTable)
      .where(eq(studentProfilesTable.userId, student.id))
      .limit(1);
    if (
      !matchStudentToClass(
        student.level,
        profile?.grade,
        tryout.level,
        tryout.grade,
      )
    )
      throw new ForbiddenException(
        'Paket ujian tidak tersedia untuk jenjang atau kelas Anda.',
      );

    // Gerbang hak akses paket berbayar (#39): paket gratis langsung terbuka,
    // paket berbayar terkunci sampai transaksinya `Berhasil`. Pemeriksaan
    // memakai `tx` yang sama, jadi hak akses dan INSERT snapshot konsisten.
    await assertPackageAccess(tx, student.id, tryout);

    const subtests = await tx
      .select()
      .from(tryoutSubtestsTable)
      .where(eq(tryoutSubtestsTable.tryoutId, tryoutId))
      .orderBy(asc(tryoutSubtestsTable.sortOrder), asc(tryoutSubtestsTable.id));
    if (!subtests.length)
      throw new ConflictException('Paket ujian belum memiliki subtes.');

    const rows = await tx
      .select({
        subtestId: questionSubtestsTable.subtestId,
        id: questionsTable.id,
        type: questionsTable.type,
        prompt: questionsTable.prompt,
        options: questionsTable.options,
        correctIndex: questionsTable.correctIndex,
        correctIndices: questionsTable.correctIndices,
        weight: questionsTable.weight,
        explanation: questionsTable.explanation,
      })
      .from(questionSubtestsTable)
      .innerJoin(
        questionsTable,
        eq(questionSubtestsTable.questionId, questionsTable.id),
      )
      .where(
        inArray(
          questionSubtestsTable.subtestId,
          subtests.map((subtest) => subtest.id),
        ),
      )
      .orderBy(asc(questionSubtestsTable.id));

    const bySubtest = new Map<number, Question[]>();
    for (const row of rows) {
      const question = toExamQuestion(row);
      if (!question) continue;
      const list = bySubtest.get(row.subtestId) ?? [];
      list.push(question);
      bySubtest.set(row.subtestId, list);
    }

    const sections = subtests.map((subtest) => ({
      title: subtest.title,
      durationMinutes: subtest.durationMinutes,
      questions: bySubtest.get(subtest.id) ?? [],
    }));

    // `timer` belum punya kolom: satu batas waktu paket untuk semua subtes,
    // tanpa perpindahan otomatis. Subtes tanpa soal tetap disusun dan ditolak
    // `validateExam` di `CbtService.start` sebagai paket belum siap.
    const exam: Exam = {
      title: tryout.title,
      durationMinutes: tryout.durationMinutes,
      timer: 'package',
      autoAdvance: false,
      sections,
    };
    // Kuota percobaan belum punya kolom: `null` berarti tanpa batas.
    return { exam, maxAttempts: null };
  }
}

/**
 * Penjaga kontrak: metode penyedia harus bisa dipakai sebagai
 * `LoadAuthorizedExam`. `implements` tidak bisa dipakai karena kontraknya tipe
 * fungsi murni (instance kelas tidak pernah memenuhinya), jadi kecocokannya
 * dipaksa di sini dan gagal kompilasi bila tanda tangan salah satu sisi berubah.
 */
export const asLoadAuthorizedExam = (
  provider: CbtPackageProvider,
): LoadAuthorizedExam => provider.loadAuthorizedExam.bind(provider);
