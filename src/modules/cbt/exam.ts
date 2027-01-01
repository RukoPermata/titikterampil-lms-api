import { BadRequestException, ConflictException } from '@nestjs/common';

/**
 * Kosakata tipe soal — satu-satunya yang dipakai bank soal, mesin ujian dan
 * frontend (#36):
 *
 * - `multiple_choice`: pilihan ganda satu jawaban (`correctIndex`)
 * - `multiple_select`: pilihan ganda kompleks, banyak jawaban (`correctIndices`)
 * - `true_false`: Benar/Salah (`correctIndex` 0 atau 1)
 * - `essay`: esai, dinilai manual pengajar
 *
 * Tidak ada lagi `single_choice` (dulu nama mesin untuk pilihan ganda satu
 * jawaban) maupun `short_answer`: bank soal tidak pernah menuliskannya, jadi
 * tidak ada soal isian singkat yang bisa masuk ke paket.
 *
 * Snapshot milik server, bukan DTO dari browser. Nomor soal mengikuti urutan
 * snapshot.
 */
export type Question = {
  prompt: string;
  weight: number;
  explanation?: string;
  image?: string;
} & (
  | {
      type: 'multiple_choice' | 'true_false';
      options: string[];
      correctIndex: number;
    }
  | { type: 'multiple_select'; options: string[]; correctIndices: number[] }
  | { type: 'essay' }
);

export type Exam = {
  title: string;
  durationMinutes: number;
  timer: 'package' | 'subtest';
  autoAdvance: boolean;
  sections: { title: string; durationMinutes: number; questions: Question[] }[];
};
export type Answers = Record<number, string | number | number[]>;

const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const validIndex = (value: unknown, options: string[]): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value < options.length;

/**
 * Tolak paket yang belum siap dinilai sebelum membuat attempt.
 *
 * `true_false` wajib tepat dua opsi: kuncinya `correctIndex` 0 atau 1, seperti
 * yang dijaga `QuestionsService.validateQuestion` saat admin menulis soal.
 */
export function validateExam(exam: Exam) {
  const invalid = () => {
    throw new ConflictException('Paket belum siap diujikan.');
  };
  if (
    !exam.title ||
    !['package', 'subtest'].includes(exam.timer) ||
    !positive(exam.durationMinutes) ||
    !exam.sections.length
  )
    invalid();
  for (const section of exam.sections) {
    if (!positive(section.durationMinutes) || !section.questions.length)
      invalid();
    for (const q of section.questions) {
      if (!q.prompt || !Number.isFinite(q.weight) || q.weight <= 0) invalid();
      switch (q.type) {
        case 'multiple_choice':
        case 'true_false':
          if (!validIndex(q.correctIndex, q.options)) invalid();
          if (q.type === 'true_false' && q.options.length !== 2) invalid();
          break;
        case 'multiple_select':
          if (
            !q.correctIndices.length ||
            new Set(q.correctIndices).size !== q.correctIndices.length ||
            !q.correctIndices.every((i) => validIndex(i, q.options))
          )
            invalid();
          break;
        case 'essay':
          break;
        default:
          invalid();
      }
    }
  }
}

/**
 * Menormalkan jawaban yang dikirim browser menurut tipe soal snapshot.
 * Jawaban kosong/`null` disimpan sebagai `null` (dihapus dari daftar jawaban).
 */
export function normalizeAnswer(
  q: Question,
  value: unknown,
): Answers[number] | null {
  if (value === null) return null;
  if ('correctIndex' in q && validIndex(value, q.options)) return value;
  if (
    q.type === 'multiple_select' &&
    Array.isArray(value) &&
    value.length <= q.options.length &&
    new Set(value).size === value.length &&
    value.every((i) => validIndex(i, q.options))
  ) {
    return value.length ? [...value].sort((a, b) => a - b) : null;
  }
  if (q.type === 'essay' && typeof value === 'string' && value.length <= 20000)
    return value.trim() || null;
  throw new BadRequestException('Jawaban tidak sesuai tipe soal.');
}

export function questions(exam: Exam) {
  return exam.sections.flatMap((section, index) =>
    section.questions.map((q) => ({ q, section: index })),
  );
}

/**
 * Skala 0–100 dengan nilai penuh per soal; soal pilihan majemuk memakai
 * kecocokan penuh (semua kunci dipilih, tanpa pilihan berlebih) dan tanpa
 * nilai minus. Esai yang belum dinilai menahan nilai akhir (`pending`).
 *
 * Ini aturan penilaian v1 yang tercatat di ADR-0003: `multiple_select` tanpa
 * nilai parsial, jawaban salah tidak mengurangi poin soal lain, dan seri papan
 * peringkat dipecah oleh waktu pengumpulan terbaik paling awal
 * (`rankLeaderboard` di `cbt.service.ts`).
 */
export function result(
  exam: Exam,
  answers: Answers,
  essayScores: Record<number, number>,
) {
  let earned = 0,
    possible = 0,
    pending = 0;
  const objective = { correct: 0, wrong: 0, empty: 0 };
  const review = questions(exam).map(({ q }, i) => {
    const answer = answers[i + 1] ?? null;
    let points: number | null;
    if (q.type === 'essay') {
      points = essayScores[i + 1] ?? null;
    } else {
      const correct =
        q.type === 'multiple_select'
          ? Array.isArray(answer) &&
            answer.length === q.correctIndices.length &&
            q.correctIndices.every((n) => answer.includes(n))
          : answer === q.correctIndex;
      points = correct ? q.weight : 0;
      objective[answer === null ? 'empty' : correct ? 'correct' : 'wrong']++;
    }
    if (points === null) pending++;
    else {
      earned += points;
      possible += q.weight;
    }
    return { ...q, number: i + 1, answer, points };
  });
  return {
    score: possible ? Math.round((100 * earned) / possible) : null,
    pending,
    objective,
    review,
  };
}
