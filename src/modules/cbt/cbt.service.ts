import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  isNotNull,
  isNull,
  lte,
  max,
  min,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import {
  cbtAttempts as attempts,
  type Attempt,
} from '../../database/schema/cbt-attempts.schema';
import {
  essaySubmissionsTable,
  type NewEssaySubmission,
} from '../../database/schema/essay-submissions.schema';
import {
  type Exam,
  normalizeAnswer,
  questions,
  result,
  validateExam,
} from './exam';

/** Handle transaksi Drizzle; di luar modul sengaja tidak diekspor lewat barrel. */
export type Tx = Parameters<Parameters<DrizzleDB['transaction']>[0]>[0];
export type Student = { id: string; level: string };
// Batas integrasi: hanya penyedia server yang memeriksa publikasi, jenjang dan hak akses.
export const CBT_PACKAGE_ACCESS = Symbol('CBT_PACKAGE_ACCESS');
export type LoadAuthorizedExam = (
  student: Student,
  tryoutId: number,
  tx: Tx,
) => Promise<{
  exam: Exam;
  maxAttempts: number | null;
}>;

const afterMinutes = (at: Date, minutes: number) =>
  new Date(at.getTime() + minutes * 60000);

/**
 * Baris antrean penilaian pengajar untuk jawaban esai yang benar-benar diisi
 * saat percobaan dikumpulkan (#37). Esai kosong tidak punya bahan untuk
 * dinilai, jadi tidak menghasilkan baris.
 *
 * `questionId` berisi nomor soal 1-based pada snapshot (bukan id bank soal),
 * karena `GradingService` memakainya sebagai nomor soal saat memanggil
 * `recordEssayScore`; `maxScore` mengikuti bobot soal supaya nilai pengajar
 * masuk rentang yang sah. `submittedAt` memakai waktu pengumpulan percobaan.
 */
function essayRows(row: Attempt, at: Date): NewEssaySubmission[] {
  return questions(row.exam).flatMap(({ q }, i) => {
    if (q.type !== 'essay') return [];
    const answer = row.answers[i + 1];
    if (typeof answer !== 'string' || !answer.trim()) return [];
    return [
      {
        studentId: row.studentId,
        tryoutId: row.tryoutId,
        questionId: String(i + 1),
        attemptId: row.id,
        // `package_name` varchar(255): judul paket juga dibatasi 255 di tabel
        // tryouts, potong di sini supaya insert tidak gagal karena batas kolom.
        packageName: row.exam.title.slice(0, 255),
        essayPrompt: q.prompt,
        essayAnswer: answer.trim(),
        maxScore: q.weight,
        status: 'Perlu Dinilai' as const,
        submittedAt: at,
      },
    ];
  });
}

function finish(row: Attempt, at: Date) {
  const { score, pending } = result(row.exam, row.answers, row.essayScores);
  return {
    submittedAt: at,
    deadline: null,
    finalScore: pending ? null : score,
  };
}

function summary(row: Attempt) {
  return {
    id: row.id,
    tryoutId: row.tryoutId,
    title: row.exam.title,
    startedAt: row.startedAt,
    submittedAt: row.submittedAt,
    finalScore: row.finalScore,
    status: !row.submittedAt
      ? 'active'
      : row.finalScore === null
        ? 'pending_grading'
        : 'final',
  };
}

function view(row: Attempt) {
  const base = {
    ...summary(row),
    revision: row.revision,
    deadline: row.deadline,
    section: row.section,
  };
  if (row.submittedAt)
    return { ...base, ...result(row.exam, row.answers, row.essayScores) };
  return {
    ...base,
    timer: row.exam.timer,
    sectionTitle: row.exam.sections[row.section].title,
    questions: questions(row.exam).flatMap(({ q, section }, i) => {
      if (row.exam.timer === 'subtest' && section !== row.section) return [];
      return [
        {
          number: i + 1,
          section,
          prompt: q.prompt,
          image: q.image,
          type: q.type,
          weight: q.weight,
          options: 'options' in q ? q.options : undefined,
          answer: row.answers[i + 1] ?? null,
        },
      ];
    }),
  };
}

/**
 * Urutan papan peringkat versi 1 (ADR-0003): nilai final terbaik menurun,
 * seri dipecah oleh waktu pengumpulan percobaan bernilai terbaik yang paling
 * awal, lalu `studentId` supaya urutan selalu deterministik bila nilainya dan
 * waktunya sama persis. Peringkat di klien mengikuti urutan baris ini.
 */
export function rankLeaderboard<
  T extends { score: number | null; bestAt: Date | null; studentId: string },
>(rows: T[]) {
  const time = (at: Date | null) => (at ? at.getTime() : Infinity);
  const score = (value: number | null) => (value === null ? -Infinity : value);
  return [...rows].sort(
    (a, b) =>
      score(b.score) - score(a.score) ||
      time(a.bestAt) - time(b.bestAt) ||
      a.studentId.localeCompare(b.studentId),
  );
}

@Injectable()
export class CbtService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    @Optional()
    @Inject(CBT_PACKAGE_ACCESS)
    private readonly loadExam?: LoadAuthorizedExam,
  ) {}

  getModuleInfo() {
    return {
      module: 'cbt',
      owner: 'Fauzan Zulfa Muhammad (103022400032)',
      databaseConnected: Boolean(this.db),
      packageSourceReady: Boolean(this.loadExam),
    };
  }

  private async update(tx: Tx, row: Attempt, change: Partial<Attempt>) {
    const [updated] = await tx
      .update(attempts)
      .set({ ...change, revision: row.revision + 1 })
      .where(eq(attempts.id, row.id))
      .returning();
    return updated;
  }

  /**
   * Menulis jawaban esai ke antrean penilaian pengajar dalam transaksi yang
   * sama dengan pengumpulan percobaan. Satu percobaan hanya dikumpulkan sekali
   * (`submit` dan `settle` sama-sama mengisi `submittedAt`), jadi baris ini
   * juga ditulis sekali.
   */
  private async writeEssays(tx: Tx, row: Attempt, at: Date) {
    const rows = essayRows(row, at);
    if (rows.length) await tx.insert(essaySubmissionsTable).values(rows);
  }

  /**
   * Menyelesaikan percobaan yang sudah dikumpulkan sekaligus jawaban esainya.
   * Nilai percobaan diperbarui lebih dulu: bila INSERT esai gagal, transaksi
   * batal dan tidak ada percobaan selesai tanpa baris antrean.
   */
  private async collect(
    tx: Tx,
    row: Attempt,
    change: Partial<Attempt>,
    at: Date,
  ) {
    const updated = await this.update(tx, row, change);
    await this.writeEssays(tx, updated, at);
    return updated;
  }

  /** Dipanggil dengan row lock. Buka ulang tidak pernah menggeser batas waktu. */
  private async settle(tx: Tx, row: Attempt, now: Date) {
    let { deadline, section } = row;
    if (!deadline || deadline > now) return row;
    while (deadline <= now) {
      if (
        row.exam.timer === 'package' ||
        section + 1 === row.exam.sections.length
      ) {
        // Batas waktu habis: percobaan dikumpulkan otomatis dengan waktu akhir
        // semula, jadi jawaban esainya juga masuk antrean penilaian (sama
        // seperti tombol kumpulkan).
        return this.collect(
          tx,
          row,
          { section, ...finish(row, deadline) },
          deadline,
        );
      }
      if (!row.exam.autoAdvance)
        return this.update(tx, row, { section, deadline: null });
      deadline = afterMinutes(
        deadline,
        row.exam.sections[++section].durationMinutes,
      );
    }
    return this.update(tx, row, { section, deadline });
  }

  async start(student: Student, tryoutId: number) {
    return this.db.transaction(async (tx) => {
      // Melindungi cek kuota dan INSERT, termasuk saat belum ada baris untuk dikunci.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${student.id}), ${tryoutId}::integer)`,
      );
      const scope = and(
        eq(attempts.studentId, student.id),
        eq(attempts.tryoutId, tryoutId),
      );
      const [active] = await tx
        .select()
        .from(attempts)
        .where(and(scope, isNull(attempts.submittedAt)))
        .for('update');
      if (active) {
        const current = await this.settle(tx, active, new Date());
        if (!current.submittedAt) return view(current);
      }
      if (!this.loadExam)
        throw new ServiceUnavailableException(
          'Sumber paket ujian belum tersedia.',
        );
      const { exam, maxAttempts } = await this.loadExam(student, tryoutId, tx);
      validateExam(exam);
      if (maxAttempts !== null) {
        const [used] = await tx
          .select({ n: count() })
          .from(attempts)
          .where(scope);
        if (!Number.isSafeInteger(maxAttempts) || used.n >= maxAttempts)
          throw new ConflictException('Jatah ujian habis.');
      }
      const startedAt = new Date();
      const [row] = await tx
        .insert(attempts)
        .values({
          studentId: student.id,
          level: student.level,
          tryoutId,
          exam,
          startedAt,
          deadline: afterMinutes(
            startedAt,
            exam.timer === 'package'
              ? exam.durationMinutes
              : exam.sections[0].durationMinutes,
          ),
        })
        .returning();
      return view(row);
    });
  }

  private async withAttempt(
    student: Student,
    id: string,
    action: (tx: Tx, row: Attempt, now: Date) => Promise<Attempt>,
  ) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(attempts)
        .where(and(eq(attempts.id, id), eq(attempts.studentId, student.id)))
        .for('update');
      if (!row) throw new NotFoundException('Percobaan tidak ditemukan.');
      const now = new Date();
      return view(await action(tx, await this.settle(tx, row, now), now));
    });
  }

  read(student: Student, id: string) {
    return this.withAttempt(student, id, (_tx, row) => Promise.resolve(row));
  }

  private checkRevision(row: Attempt, revision: number) {
    if (row.submittedAt || row.revision !== revision)
      throw new ConflictException('Muat ulang percobaan terbaru.');
  }

  answer(
    student: Student,
    id: string,
    number: number,
    revision: number,
    value: unknown,
  ) {
    return this.withAttempt(student, id, (tx, row) => {
      this.checkRevision(row, revision);
      const item = questions(row.exam)[number - 1];
      if (!item) throw new NotFoundException('Nomor soal tidak ditemukan.');
      if (
        !row.deadline ||
        (row.exam.timer === 'subtest' && item.section !== row.section)
      )
        throw new ConflictException('Subtes terkunci.');
      const answers = { ...row.answers };
      const answer = normalizeAnswer(item.q, value);
      if (answer === null) delete answers[number];
      else answers[number] = answer;
      return this.update(tx, row, { answers });
    });
  }

  next(student: Student, id: string, revision: number) {
    return this.withAttempt(student, id, (tx, row, now) => {
      this.checkRevision(row, revision);
      if (row.deadline)
        throw new ConflictException('Waktu subtes belum habis.');
      const section = row.section + 1;
      return this.update(tx, row, {
        section,
        deadline: afterMinutes(now, row.exam.sections[section].durationMinutes),
      });
    });
  }

  submit(student: Student, id: string, revision: number) {
    return this.withAttempt(student, id, async (tx, row, now) => {
      // Percobaan yang sudah dikumpulkan (termasuk oleh `settle` saat batas
      // waktu habis) tidak menulis ulang baris antrean penilaian.
      if (row.submittedAt) return row;
      this.checkRevision(row, revision);
      return this.collect(tx, row, finish(row, now), now);
    });
  }

  /** Integrasi internal penilaian pengajar; otorisasi penilai tetap milik modul grading. */
  async recordEssayScore(id: string, number: number, points: number) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(attempts)
        .where(eq(attempts.id, id))
        .for('update');
      if (!row?.submittedAt)
        throw new ConflictException('Percobaan belum selesai.');
      const q = questions(row.exam)[number - 1]?.q;
      if (
        q?.type !== 'essay' ||
        !Number.isFinite(points) ||
        points < 0 ||
        points > q.weight
      )
        throw new BadRequestException('Nilai esai tidak valid.');
      const essayScores = { ...row.essayScores, [number]: points };
      const { score, pending } = result(row.exam, row.answers, essayScores);
      return summary(
        await this.update(tx, row, {
          essayScores,
          finalScore: pending ? null : score,
        }),
      );
    });
  }

  private async settleDue(tx: Tx, scope: SQL) {
    const now = new Date();
    const rows = await tx
      .select()
      .from(attempts)
      .where(and(scope, lte(attempts.deadline, now)))
      .orderBy(attempts.id)
      .for('update');
    for (const row of rows) await this.settle(tx, row, now);
  }

  history(student: Student) {
    return this.db.transaction(async (tx) => {
      const scope = eq(attempts.studentId, student.id);
      await this.settleDue(tx, scope);
      return tx
        .select({
          id: attempts.id,
          tryoutId: attempts.tryoutId,
          title: sql<string>`${attempts.exam}->>'title'`,
          startedAt: attempts.startedAt,
          submittedAt: attempts.submittedAt,
          finalScore: attempts.finalScore,
        })
        .from(attempts)
        .where(scope)
        .orderBy(desc(attempts.startedAt));
    });
  }

  leaderboard(student: Student, tryoutId: number) {
    return this.db.transaction(async (tx) => {
      const scope = and(
        eq(attempts.tryoutId, tryoutId),
        eq(attempts.level, student.level),
      )!;
      await this.settleDue(tx, scope);
      // Nilai terbaik per peserta; `bestAt` waktu pengumpulan paling awal di
      // antara percobaan yang nilainya sama dengan nilai terbaik peserta itu
      // (subquery berkorelasi, jadi tidak perlu klausa FILTER yang tidak
      // disediakan drizzle). Tanpa filter itu `min(submitted_at)` akan ikut
      // menghitung percobaan bernilai rendah. Invarian yang membuat `min`
      // benar: `final_score` hanya terisi pada percobaan yang sudah
      // dikumpulkan (`finish`/`settle`/`recordEssayScore`), jadi `submitted_at`
      // selalu terisi saat `final_score` tidak null.
      const bestAt = min(attempts.submittedAt);
      const rows = await tx
        .select({
          score: max(attempts.finalScore),
          bestAt,
          isSelf: sql<boolean>`${attempts.studentId} = ${student.id}`,
          studentId: attempts.studentId,
        })
        .from(attempts)
        .where(
          and(
            scope,
            isNotNull(attempts.finalScore),
            // Subquery berkorelasi: nilai terbaik peserta itu pada paket dan
            // jenjang yang sama. `b` = baris pembanding percobaan lain.
            sql`${attempts.finalScore} = (select max(b.final_score) from ${attempts} as b where b.student_id = ${attempts.studentId} and b.tryout_id = ${attempts.tryoutId} and b.level = ${attempts.level} and b.final_score is not null)`,
          ),
        )
        .groupBy(attempts.studentId)
        // Urutan SQL mengikuti aturan seri yang sama (ADR-0003); `rankLeaderboard`
        // di bawah menjaga urutan itu terhadap sisa nilai seri yang sama.
        .orderBy(
          desc(max(attempts.finalScore)),
          min(attempts.submittedAt),
          attempts.studentId,
        );
      return rankLeaderboard(rows).map(({ score, isSelf }) => ({
        score,
        isSelf,
      }));
    });
  }
}
