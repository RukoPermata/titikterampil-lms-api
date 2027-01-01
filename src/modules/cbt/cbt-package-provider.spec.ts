import {
  ConflictException,
  ForbiddenException,
  Global,
  Module,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import { AppModule } from '../../app.module';
import { CbtModule } from './cbt.module';
import {
  asLoadAuthorizedExam,
  CbtPackageProvider,
} from './cbt-package.provider';
import { CBT_PACKAGE_ACCESS, CbtService, type Student } from './cbt.service';

/**
 * Mock transaksi Drizzle minimum untuk penyedia paket ujian: `select` menjawab
 * baris menurut tabel yang dibaca, dalam urutan panggilan yang sama seperti
 * `CbtPackageProvider.loadAuthorizedExam` — tryout, profil, subtes, lalu soal.
 *
 * `limit(1)` dan `orderBy()` mengembalikan daftar baris yang sudah disiapkan.
 * Setiap pemanggilan `select` mengambil hasil berikutnya dari `hasil`.
 */
function mockTx(hasil: unknown[][]) {
  const sisa = [...hasil];
  const select = jest.fn(() => {
    const baris = sisa.shift() ?? [];
    const builder = {
      from: () => builder,
      where: () => builder,
      orderBy: jest.fn().mockResolvedValue(baris),
      innerJoin: () => builder,
      limit: jest.fn().mockResolvedValue(baris),
      for: jest.fn().mockResolvedValue(baris),
    };
    return builder;
  });
  return { tx: { select }, select };
}

const TRYOUT = {
  id: 1,
  title: 'Tryout Matematika SMA',
  level: 'SMA',
  grade: '12',
  subject: 'Matematika',
  durationMinutes: 90,
  price: 0,
  isFree: true,
  status: 'published',
};

const SUBTES = [
  {
    id: 10,
    tryoutId: 1,
    title: 'Penalaran Umum',
    durationMinutes: 30,
    sortOrder: 1,
  },
  {
    id: 11,
    tryoutId: 1,
    title: 'Matematika',
    durationMinutes: 45,
    sortOrder: 2,
  },
];

/** Baris soal bank untuk subtes 10 dan 11, semuanya bersambung lewat `question_subtests`. */
const SOAL = [
  {
    subtestId: 10,
    id: 100,
    type: 'multiple_select',
    prompt: 'Pilih bilangan prima.',
    options: ['2', '4', '3'],
    correctIndex: null,
    correctIndices: [0, 2],
    weight: 2,
    explanation: '2 dan 3 prima.',
  },
  {
    subtestId: 10,
    id: 101,
    type: 'true_false',
    prompt: '0 adalah bilangan genap.',
    options: null,
    correctIndex: 0,
    correctIndices: null,
    weight: 1,
    explanation: null,
  },
  {
    subtestId: 11,
    id: 102,
    type: 'multiple_choice',
    prompt: 'Hasil 2 + 2 adalah…',
    options: ['3', '4'],
    correctIndex: 1,
    correctIndices: null,
    weight: 1,
    explanation: null,
  },
  {
    subtestId: 11,
    id: 103,
    type: 'essay',
    prompt: 'Jelaskan mengapa 0 disebut bilangan genap.',
    options: null,
    correctIndex: null,
    correctIndices: null,
    weight: 4,
    explanation: null,
  },
];

const SISWA = { id: '11111111-1111-4111-8111-111111111111', level: 'SMA' };

describe('CbtPackageProvider — sumber paket ujian', () => {
  it('menyusun paket terbit untuk jenjang-kelas siswa dalam kosakata bank soal', async () => {
    const { tx } = mockTx([[TRYOUT], [{ grade: '12' }], SUBTES, SOAL]);
    const provider = new CbtPackageProvider();

    const hasil = await provider.loadAuthorizedExam(SISWA, 1, tx as never);

    expect(hasil.maxAttempts).toBeNull();
    expect(hasil.exam.title).toBe('Tryout Matematika SMA');
    expect(hasil.exam.timer).toBe('package');
    expect(hasil.exam.durationMinutes).toBe(90);
    expect(hasil.exam.sections.map((s) => s.title)).toEqual([
      'Penalaran Umum',
      'Matematika',
    ]);
    expect(hasil.exam.sections.map((s) => s.durationMinutes)).toEqual([30, 45]);

    // Kosakata bank dan mesin ujian sama sejak #36: tidak ada pemetaan tipe,
    // hanya `true_false` tanpa opsi yang kembali ke opsi bawaan bank.
    expect(hasil.exam.sections[0].questions[0]).toEqual({
      prompt: 'Pilih bilangan prima.',
      weight: 2,
      explanation: '2 dan 3 prima.',
      type: 'multiple_select',
      options: ['2', '4', '3'],
      correctIndices: [0, 2],
    });
    expect(hasil.exam.sections[0].questions[1]).toEqual({
      prompt: '0 adalah bilangan genap.',
      weight: 1,
      type: 'true_false',
      options: ['Benar', 'Salah'],
      correctIndex: 0,
    });
    expect(hasil.exam.sections[1].questions[0]).toEqual({
      prompt: 'Hasil 2 + 2 adalah…',
      weight: 1,
      type: 'multiple_choice',
      options: ['3', '4'],
      correctIndex: 1,
    });
    // Esai tidak membawa kunci apa pun ke snapshot.
    expect(hasil.exam.sections[1].questions[1]).toEqual({
      prompt: 'Jelaskan mengapa 0 disebut bilangan genap.',
      weight: 4,
      type: 'essay',
    });
  });

  it('melempar NotFoundException bila paket tidak ada', async () => {
    const { tx } = mockTx([[]]);
    const provider = new CbtPackageProvider();

    await expect(
      provider.loadAuthorizedExam(SISWA, 999, tx as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('menolak paket yang belum terbit sebagai tidak ditemukan, sebelum membaca profil atau soal', async () => {
    // Draf dan arsip dijawab sama dengan paket yang tidak ada: peserta tidak
    // perlu tahu paket apa yang belum terbit.
    const { tx, select } = mockTx([[{ ...TRYOUT, status: 'draft' }]]);
    const provider = new CbtPackageProvider();

    await expect(
      provider.loadAuthorizedExam(SISWA, 1, tx as never),
    ).rejects.toThrow(NotFoundException);
    // Hanya query tryout yang berjalan; belum menyingkap isi paket draf.
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('menolak peserta yang jenjang-kelasnya tidak cocok dengan paket', async () => {
    const { tx } = mockTx([[TRYOUT], [{ grade: '11' }]]);
    const provider = new CbtPackageProvider();

    await expect(
      provider.loadAuthorizedExam(SISWA, 1, tx as never),
    ).rejects.toThrow(ForbiddenException);
  });

  it('menolak peserta tanpa profil jenjang-kelas yang sah', async () => {
    const { tx } = mockTx([[TRYOUT], []]);
    const provider = new CbtPackageProvider();

    await expect(
      provider.loadAuthorizedExam(SISWA, 1, tx as never),
    ).rejects.toThrow(ForbiddenException);
  });

  it('menolak paket terbit yang belum punya subtes', async () => {
    const { tx } = mockTx([[TRYOUT], [{ grade: '12' }], []]);
    const provider = new CbtPackageProvider();

    await expect(
      provider.loadAuthorizedExam(SISWA, 1, tx as never),
    ).rejects.toThrow(ConflictException);
  });

  it('membiarkan subtes tanpa soal lolos ke validateExam sebagai paket belum siap', async () => {
    // Penyedia tidak memutuskan sendiri soal "cukup": section kosong tetap
    // disusun, lalu `validateExam` di `CbtService.start` yang menolak paket.
    const { tx } = mockTx([[TRYOUT], [{ grade: '12' }], SUBTES, []]);
    const provider = new CbtPackageProvider();

    const { exam } = await provider.loadAuthorizedExam(SISWA, 1, tx as never);

    expect(exam.sections.map((s) => s.questions.length)).toEqual([0, 0]);
  });
});

/**
 * Mock `DrizzleDB` minimum untuk `CbtService.start`: transaksi menjalankan
 * callback dengan `tx` yang menjawab kunci advisory, cek percobaan aktif, lalu
 * INSERT snapshot. `jawab` menentukan baris hasil `select` per query.
 */
function mockDb(jawab: {
  aktif?: unknown[];
  tryout?: unknown[];
  profil?: unknown[];
  subtes?: unknown[];
  soal?: unknown[];
}) {
  const txSelect = jest
    .fn()
    // `start`: percobaan aktif yang belum dikumpulkan
    .mockReturnValueOnce({
      from: () => ({
        where: () => ({ for: jest.fn().mockResolvedValue(jawab.aktif ?? []) }),
      }),
    })
    // penyedia: tryout
    .mockReturnValueOnce({
      from: () => ({
        where: () => ({
          limit: jest.fn().mockResolvedValue(jawab.tryout ?? []),
        }),
      }),
    })
    // penyedia: profil siswa
    .mockReturnValueOnce({
      from: () => ({
        where: () => ({
          limit: jest.fn().mockResolvedValue(jawab.profil ?? []),
        }),
      }),
    })
    // penyedia: subtes
    .mockReturnValueOnce({
      from: () => ({
        where: () => ({
          orderBy: jest.fn().mockResolvedValue(jawab.subtes ?? []),
        }),
      }),
    })
    // penyedia: soal per subtes
    .mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => ({
            orderBy: jest.fn().mockResolvedValue(jawab.soal ?? []),
          }),
        }),
      }),
    });

  const insertRow = jest.fn();

  const tx = {
    execute: jest.fn().mockResolvedValue([]),
    select: txSelect,
    insert: () => ({
      values: (nilai: Record<string, unknown>) => {
        insertRow(nilai);
        return {
          returning: jest.fn().mockResolvedValue([
            {
              id: '22222222-2222-4222-8222-222222222222',
              revision: 0,
              section: 0,
              answers: {},
              essayScores: {},
              submittedAt: null,
              finalScore: null,
              deadline: new Date(Date.now() + 5400000),
              ...nilai,
            },
          ]),
        };
      },
    }),
  };

  const db = {
    transaction: jest.fn(async (action: (tx: unknown) => Promise<unknown>) =>
      action(tx),
    ),
  } as unknown as DrizzleDB;

  return { db, insertRow };
}

describe('CbtService.start dengan penyedia paket terdaftar', () => {
  it('tanpa penyedia, mulai percobaan baru masih 503 — dengan penyedia tidak lagi', async () => {
    const tanpa = new CbtService(
      mockDb({
        tryout: [TRYOUT],
        profil: [{ grade: '12' }],
        subtes: SUBTES,
        soal: SOAL,
      }).db,
    );
    await expect(tanpa.start(SISWA as Student, 1)).rejects.toThrow(
      'Sumber paket ujian belum tersedia.',
    );

    const dengan = new CbtService(
      mockDb({
        tryout: [TRYOUT],
        profil: [{ grade: '12' }],
        subtes: SUBTES,
        soal: SOAL,
      }).db,
      asLoadAuthorizedExam(new CbtPackageProvider()),
    );
    await expect(dengan.start(SISWA as Student, 1)).resolves.toBeDefined();
  });

  it('memulai percobaan baru dan mengembalikan soal tanpa kunci jawaban', async () => {
    const { db, insertRow } = mockDb({
      tryout: [TRYOUT],
      profil: [{ grade: '12' }],
      subtes: SUBTES,
      soal: SOAL,
    });
    const provider = new CbtPackageProvider();
    const service = new CbtService(db, asLoadAuthorizedExam(provider));

    const attempt = (await service.start(SISWA as Student, 1)) as unknown as {
      status: string;
      tryoutId: number;
      timer: string;
      questions: Array<Record<string, unknown>>;
    };

    expect(attempt.status).toBe('active');
    expect(attempt.tryoutId).toBe(1);
    expect(attempt.timer).toBe('package');
    // Snapshot menyimpan kunci untuk dinilai server; yang sampai ke klien hanya prompt/opsi.
    const questions = attempt.questions;
    expect(questions).toHaveLength(4);
    expect(questions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ number: 1, type: 'multiple_select' }),
        expect.objectContaining({ number: 2, type: 'true_false' }),
        expect.objectContaining({ number: 3, type: 'multiple_choice' }),
        expect.objectContaining({ number: 4, type: 'essay' }),
      ]),
    );
    for (const q of questions) {
      expect(q).not.toHaveProperty('correctIndex');
      expect(q).not.toHaveProperty('correctIndices');
      expect(q).not.toHaveProperty('explanation');
    }

    // Snapshot lengkap dengan kunci tersimpan pada baris percobaan.
    expect(insertRow).toHaveBeenCalledTimes(1);
    const snapshot = insertRow.mock.calls[0][0].exam as {
      sections: Array<{ questions: Array<Record<string, unknown>> }>;
    };
    expect(snapshot.sections[0].questions[0]).toHaveProperty('correctIndices');
  });

  it('status modul melaporkan sumber paket siap setelah penyedia terdaftar', () => {
    const siap = new CbtService(
      {} as DrizzleDB,
      asLoadAuthorizedExam(new CbtPackageProvider()),
    );
    const kosong = new CbtService({} as DrizzleDB);

    expect(siap.getModuleInfo().packageSourceReady).toBe(true);
    expect(kosong.getModuleInfo().packageSourceReady).toBe(false);
  });
});

/**
 * Baris percobaan yang tetap hidup selama satu pengujian: `select` pada
 * `withAttempt` mengembalikannya, `UPDATE ... RETURNING` memperbaruinya.
 * `mockDb` dari `start` tidak dipakai lagi setelah snapshot terbentuk.
 */
function barisPercobaan(awal: Record<string, unknown>) {
  let baris: Record<string, unknown> = { ...awal };
  const update = jest.fn();
  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({ for: jest.fn().mockResolvedValue([baris]) }),
      }),
    }),
    update: () => ({
      set: (perubahan: Record<string, unknown>) => {
        update(perubahan);
        return {
          where: () => ({
            returning: jest
              .fn()
              .mockResolvedValue([(baris = { ...baris, ...perubahan })]),
          }),
        };
      },
    }),
  };
  const db = {
    transaction: jest.fn(async (action: (tx: unknown) => Promise<unknown>) =>
      action(tx),
    ),
  } as unknown as DrizzleDB;
  return { db, update };
}

describe('CbtService — paket hasil rakitan admin dikerjakan sampai dinilai', () => {
  it('start → answer keempat tipe soal → submit → skor, lalu esai dinilai pengajar', async () => {
    const { db: dbMulai, insertRow } = mockDb({
      tryout: [TRYOUT],
      profil: [{ grade: '12' }],
      subtes: SUBTES,
      soal: SOAL,
    });
    const mulai = new CbtService(
      dbMulai,
      asLoadAuthorizedExam(new CbtPackageProvider()),
    );

    const attempt = (await mulai.start(SISWA as Student, 1)) as unknown as {
      id: string;
      questions: Array<{ number: number; type: string }>;
    };
    // Keempat tipe soal bank sampai ke klien dalam kosakata yang sama, tanpa kunci.
    expect(attempt.questions.map((q) => q.type)).toEqual([
      'multiple_select',
      'true_false',
      'multiple_choice',
      'essay',
    ]);

    // Mulai dari snapshot yang benar-benar ditulis `start` ke baris percobaan.
    const tersimpan = insertRow.mock.calls[0][0] as Record<string, unknown>;
    const { db, update } = barisPercobaan({
      id: attempt.id,
      revision: 0,
      section: 0,
      answers: {},
      essayScores: {},
      submittedAt: null,
      finalScore: null,
      deadline: new Date(Date.now() + 3600000),
      ...tersimpan,
    });
    const service = new CbtService(db);
    let revisi = 0;

    // Jawaban tiap tipe lewat jalur yang sama dengan `PUT .../answers/:number`.
    const jawab = async (number: number, value: unknown) => {
      const hasil = (await service.answer(
        SISWA as Student,
        attempt.id,
        number,
        revisi,
        value,
      )) as unknown as { revision: number };
      revisi = hasil.revision;
    };

    await jawab(1, [0, 2]); // multiple_select: semua kunci dipilih
    await jawab(2, 0); // true_false: Benar
    await jawab(3, 1); // multiple_choice: 4
    await jawab(4, 'Nol habis dibagi dua.'); // essay

    const selesai = (await service.submit(
      SISWA as Student,
      attempt.id,
      revisi,
    )) as unknown as {
      status: string;
      pending: number;
      score: number | null;
      objective: { correct: number; wrong: number; empty: number };
      review: Array<{ number: number; type: string; points: number | null }>;
    };

    // Esai belum dinilai: nilai akhir belum ada, tiga soal objektif sudah dinilai.
    expect(selesai.status).toBe('pending_grading');
    expect(selesai.pending).toBe(1);
    // Skor sementara hanya dari soal yang sudah dinilai (4 dari 4 poin objektif);
    // soal esai belum masuk penyebut sampai pengajar menetapkan poinnya.
    expect(selesai.score).toBe(100);
    expect(selesai.objective).toEqual({ correct: 3, wrong: 0, empty: 0 });
    expect(selesai.review.map((r) => r.points)).toEqual([2, 1, 1, null]);

    const dinilai = await service.recordEssayScore(attempt.id, 4, 3);
    expect(dinilai).toMatchObject({
      status: 'final',
      finalScore: 88, // 7 dari 8 poin: 2 + 1 + 1 + 3
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        finalScore: null,
        submittedAt: expect.any(Date),
      }),
    );
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ finalScore: 88, essayScores: { 4: 3 } }),
    );
  });

  it('menolak jawaban yang tidak sesuai tipe soal paket', async () => {
    const { db, update } = barisPercobaan({
      id: '22222222-2222-4222-8222-222222222222',
      revision: 0,
      section: 0,
      answers: {},
      essayScores: {},
      submittedAt: null,
      finalScore: null,
      deadline: new Date(Date.now() + 3600000),
      exam: {
        title: 'Tryout Matematika SMA',
        durationMinutes: 90,
        timer: 'package',
        autoAdvance: false,
        sections: [
          {
            title: 'Penalaran Umum',
            durationMinutes: 30,
            questions: [
              {
                type: 'multiple_select',
                prompt: 'Pilih bilangan prima.',
                options: ['2', '4', '3'],
                correctIndices: [0, 2],
                weight: 2,
              },
            ],
          },
        ],
      },
    });
    const service = new CbtService(db);

    // Angka tunggal untuk soal pilihan majemuk ditolak sebagai 400.
    await expect(
      service.answer(
        SISWA as Student,
        '22222222-2222-4222-8222-222222222222',
        1,
        0,
        0,
      ),
    ).rejects.toThrow('Jawaban tidak sesuai tipe soal.');
    // Jawaban tidak sah tidak pernah ditulis ke baris percobaan.
    expect(update).not.toHaveBeenCalled();
  });
});

/** `DatabaseModule` global di produksi; di sini cukup token `DRIZZLE_DB` kosong. */
@Global()
@Module({
  providers: [{ provide: DRIZZLE_DB, useValue: {} }],
  exports: [DRIZZLE_DB],
})
class FakeDatabaseModule {}

describe('CbtModule — pemasangan penyedia paket ujian', () => {
  it('mendaftarkan CBT_PACKAGE_ACCESS sehingga CbtService melihat sumber paket siap', async () => {
    const modul = await Test.createTestingModule({
      imports: [FakeDatabaseModule, CbtModule],
    }).compile();

    const service = modul.get(CbtService);
    const akses = modul.get(CBT_PACKAGE_ACCESS);

    expect(typeof akses).toBe('function');
    expect(service.getModuleInfo().packageSourceReady).toBe(true);
    await modul.close();
  });

  it('CbtModule terpasang di AppModule sehingga penyedia benar-benar aktif saat boot', () => {
    // Tanpa ini, menghapus `CbtModule` dari import `AppModule` akan
    // mengembalikan 503 di produksi tanpa satu pun tes yang gagal.
    const imported = Reflect.getMetadata('imports', AppModule) as unknown[];
    expect(imported).toContain(CbtModule);
  });
});
