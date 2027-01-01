import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  type Answers,
  type Exam,
  normalizeAnswer,
  result,
  validateExam,
} from './exam';

/** Satu paket berisi keempat tipe soal yang bisa ditulis bank soal. */
const PAKET: Exam = {
  title: 'Tryout Campuran',
  durationMinutes: 60,
  timer: 'package',
  autoAdvance: false,
  sections: [
    {
      title: 'Penalaran Umum',
      durationMinutes: 60,
      questions: [
        {
          // 1
          type: 'multiple_choice',
          prompt: 'Hasil 2 + 2 adalah…',
          options: ['3', '4'],
          correctIndex: 1,
          weight: 1,
        },
        {
          // 2
          type: 'multiple_select',
          prompt: 'Pilih bilangan prima.',
          options: ['2', '4', '3'],
          correctIndices: [0, 2],
          weight: 2,
        },
        {
          // 3
          type: 'true_false',
          prompt: '0 adalah bilangan genap.',
          options: ['Benar', 'Salah'],
          correctIndex: 0,
          weight: 1,
        },
        {
          // 4
          type: 'essay',
          prompt: 'Jelaskan mengapa 0 disebut genap.',
          weight: 4,
        },
      ],
    },
  ],
};

describe('validateExam — kosakata tipe soal hasil unifikasi #36', () => {
  it('menerima paket dengan multiple_choice, multiple_select, true_false dan essay', () => {
    expect(() => validateExam(PAKET)).not.toThrow();
  });

  it.each([
    [
      'single_choice',
      { type: 'single_choice', options: ['a', 'b'], correctIndex: 0 },
    ],
    [
      'multiple_choice dengan correctIndices',
      { type: 'multiple_choice', options: ['a', 'b'], correctIndices: [0] },
    ],
    ['short_answer', { type: 'short_answer', correctAnswer: '  ' }],
    ['tipe tak dikenal', { type: 'matching', options: ['a', 'b'] }],
  ])('menolak %s sebagai paket belum siap diujikan', (_nama, soal) => {
    const exam = {
      ...PAKET,
      sections: [
        {
          ...PAKET.sections[0],
          questions: [{ prompt: 'Soal', weight: 1, ...soal }],
        },
      ],
    } as unknown as Exam;

    expect(() => validateExam(exam)).toThrow(ConflictException);
  });

  it('menolak kunci yang tidak menunjuk opsi yang ada', () => {
    const exam = (correctIndex: number) => ({
      ...PAKET,
      sections: [
        {
          ...PAKET.sections[0],
          questions: [
            {
              type: 'multiple_choice' as const,
              prompt: 'Soal',
              options: ['a', 'b'],
              correctIndex,
              weight: 1,
            },
          ],
        },
      ],
    });

    expect(() => validateExam(exam(2))).toThrow(ConflictException);
    expect(() => validateExam(exam(0))).not.toThrow();
  });

  it('menolak true_false yang opsinya bukan tepat dua', () => {
    const exam = {
      ...PAKET,
      sections: [
        {
          ...PAKET.sections[0],
          questions: [
            {
              type: 'true_false' as const,
              prompt: 'Soal',
              options: ['a', 'b', 'c'],
              correctIndex: 1,
              weight: 1,
            },
          ],
        },
      ],
    };

    expect(() => validateExam(exam)).toThrow(ConflictException);
  });

  it('menolak multiple_select tanpa kunci, dengan kunci ganda atau di luar opsi', () => {
    const exam = (correctIndices: number[]) => ({
      ...PAKET,
      sections: [
        {
          ...PAKET.sections[0],
          questions: [
            {
              type: 'multiple_select' as const,
              prompt: 'Soal',
              options: ['a', 'b'],
              correctIndices,
              weight: 1,
            },
          ],
        },
      ],
    });

    expect(() => validateExam(exam([]))).toThrow(ConflictException);
    expect(() => validateExam(exam([0, 0]))).toThrow(ConflictException);
    expect(() => validateExam(exam([0, 2]))).toThrow(ConflictException);
    expect(() => validateExam(exam([0, 1]))).not.toThrow();
  });
});

describe('normalizeAnswer — jawaban per tipe soal', () => {
  const [pilihan, majemuk, benarSalah, esai] = PAKET.sections[0].questions;

  it('multiple_choice dan true_false menerima satu indeks opsi', () => {
    expect(normalizeAnswer(pilihan, 1)).toBe(1);
    expect(normalizeAnswer(pilihan, null)).toBeNull();
    expect(() => normalizeAnswer(pilihan, [1])).toThrow(BadRequestException);
    expect(() => normalizeAnswer(pilihan, 2)).toThrow(BadRequestException);
    expect(normalizeAnswer(benarSalah, 0)).toBe(0);
    expect(() => normalizeAnswer(benarSalah, 'Benar')).toThrow(
      BadRequestException,
    );
  });

  it('multiple_select menerima array indeks, mengurutkan, dan menolak duplikat', () => {
    expect(normalizeAnswer(majemuk, [2, 0])).toEqual([0, 2]);
    expect(normalizeAnswer(majemuk, [])).toBeNull();
    expect(() => normalizeAnswer(majemuk, [0, 0])).toThrow(BadRequestException);
    expect(() => normalizeAnswer(majemuk, [3])).toThrow(BadRequestException);
    expect(() => normalizeAnswer(majemuk, 0)).toThrow(BadRequestException);
  });

  it('essay menerima teks, memangkas spasi, dan menolak teks terlalu panjang', () => {
    expect(normalizeAnswer(esai, '  0 habis dibagi 2  ')).toBe(
      '0 habis dibagi 2',
    );
    expect(normalizeAnswer(esai, '   ')).toBeNull();
    expect(() => normalizeAnswer(esai, 'x'.repeat(20001))).toThrow(
      BadRequestException,
    );
  });
});

describe('result — setiap tipe soal dinilai', () => {
  /** Satu soal saja, supaya `objective` tidak mencampur soal yang tidak dijawab. */
  const satu = (nomor: number): Exam => ({
    ...PAKET,
    sections: [
      { ...PAKET.sections[0], questions: [PAKET.sections[0].questions[nomor]] },
    ],
  });

  it('multiple_choice: kunci benar dapat nilai penuh, salah nol', () => {
    const benar = result(satu(0), { 1: 1 }, {});
    expect(benar.review[0]).toMatchObject({ number: 1, answer: 1, points: 1 });
    expect(benar.objective).toEqual({ correct: 1, wrong: 0, empty: 0 });
    expect(benar.score).toBe(100);

    const salah = result(satu(0), { 1: 0 }, {});
    expect(salah.review[0].points).toBe(0);
    expect(salah.objective).toEqual({ correct: 0, wrong: 1, empty: 0 });
    expect(salah.score).toBe(0);
  });

  it('multiple_select: semua kunci dipilih dapat nilai penuh, kurang satu pun nol', () => {
    const penuh = result(satu(1), { 1: [0, 2] }, {});
    expect(penuh.review[0].points).toBe(2);
    expect(penuh.score).toBe(100);

    // Kecocokan penuh, tanpa nilai parsial: [0] dan [0, 1, 2] sama-sama nol.
    expect(result(satu(1), { 1: [0] }, {}).review[0].points).toBe(0);
    expect(result(satu(1), { 1: [0, 1, 2] }, {}).review[0].points).toBe(0);
  });

  it('true_false: kunci Benar dapat nilai penuh, Salah nol', () => {
    expect(result(satu(2), { 1: 0 }, {}).review[0].points).toBe(1);
    expect(result(satu(2), { 1: 1 }, {}).review[0].points).toBe(0);
  });

  it('essay: menunggu koreksi pengajar, lalu nilainya dari essayScores', () => {
    const jawaban: Answers = { 1: '0 habis dibagi 2' };
    const menunggu = result(satu(3), jawaban, {});
    expect(menunggu.review[0].points).toBeNull();
    expect(menunggu.pending).toBe(1);
    // Esai yang belum dinilai tidak memberi poin maupun bobot penyebut.
    expect(menunggu.score).toBeNull();

    const dinilai = result(satu(3), jawaban, { 1: 3 });
    expect(dinilai.review[0].points).toBe(3);
    expect(dinilai.pending).toBe(0);
    // 3 dari 4 poin soal esai → 75.
    expect(dinilai.score).toBe(75);
  });

  it('menghitung seluruh paket: nilai berbobot skala 0–100 tanpa nilai minus', () => {
    const hasil = result(
      PAKET,
      { 1: 1, 2: [0, 2], 3: 0, 4: '0 genap' },
      { 4: 4 },
    );

    // Bobot 1 + 2 + 1 + 4 = 8, semuanya benar.
    expect(hasil.review.map((r) => r.points)).toEqual([1, 2, 1, 4]);
    expect(hasil.objective).toEqual({ correct: 3, wrong: 0, empty: 0 });
    expect(hasil.score).toBe(100);

    // Jawaban salah tidak mengurangi poin soal lain (tanpa nilai minus).
    const separuh = result(
      PAKET,
      { 1: 1, 2: [0], 3: 1, 4: '0 genap' },
      { 4: 4 },
    );
    expect(separuh.score).toBe(63); // 5 dari 8

    const kosong = result(PAKET, {}, { 4: 0 });
    expect(kosong.objective).toEqual({ correct: 0, wrong: 0, empty: 3 });
    expect(kosong.score).toBe(0);
  });
});
