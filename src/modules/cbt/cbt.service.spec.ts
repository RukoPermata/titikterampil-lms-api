import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { DrizzleDB } from '../../database/database.module';
import type { Exam } from './exam';
import { CbtService, rankLeaderboard, type Student } from './cbt.service';
import type { Attempt } from '../../database/schema/cbt-attempts.schema';

/**
 * Mock transaksi minimum untuk `leaderboard`: `settleDue` membaca percobaan
 * kedaluwarsa lalu query leaderboard membaca satu baris per peserta. Kedua
 * `select` memakai builder yang sama; hasilnya disiapkan berurutan.
 */
function mockDb(hasil: unknown[][]) {
  const sisa = [...hasil];
  const selects: Record<string, unknown>[] = [];
  const wheres: unknown[] = [];
  const orders: unknown[] = [];
  const select = jest.fn((fields: Record<string, unknown>) => {
    selects.push(fields);
    const baris = sisa.shift() ?? [];
    const builder = {
      from: () => builder,
      where: (where: unknown) => {
        wheres.push(where);
        return builder;
      },
      groupBy: () => builder,
      orderBy: (...order: unknown[]) => {
        orders.push(order);
        return Object.assign(Promise.resolve(baris), {
          for: () => Promise.resolve(baris),
        });
      },
      for: () => Promise.resolve(baris),
    };
    return builder;
  });
  const tx = { select };
  const db = {
    transaction: <T>(cb: (tx: unknown) => T) => cb(tx),
  } as unknown as DrizzleDB;
  return { db, selects, wheres, orders };
}

const PESERTA: Student = { id: 'saya', level: 'SMA' };

describe('rankLeaderboard — aturan seri v1 (ADR-0003)', () => {
  const baris = (
    studentId: string,
    score: number | null,
    bestAt: string | null,
  ) => ({ studentId, score, bestAt: bestAt ? new Date(bestAt) : null });

  it('mengurutkan nilai menurun lebih dulu', () => {
    const hasil = rankLeaderboard([
      baris('b', 70, '2027-01-01T08:00:00Z'),
      baris('a', 90, '2027-01-01T09:00:00Z'),
      baris('c', 80, '2027-01-01T07:00:00Z'),
    ]);
    expect(hasil.map((r) => r.studentId)).toEqual(['a', 'c', 'b']);
  });

  it('seri nilai dipecah oleh waktu pengumpulan terbaik paling awal', () => {
    const hasil = rankLeaderboard([
      baris('b', 80, '2027-01-01T10:00:00Z'),
      baris('a', 80, '2027-01-01T09:00:00Z'),
      baris('c', 80, '2027-01-01T11:00:00Z'),
    ]);
    expect(hasil.map((r) => r.studentId)).toEqual(['a', 'b', 'c']);
  });

  it('nilai dan waktu sama persis dipecah oleh studentId, tanpa mengubah input', () => {
    const input = [
      baris('b', 80, '2027-01-01T09:00:00Z'),
      baris('a', 80, '2027-01-01T09:00:00Z'),
    ];
    const hasil = rankLeaderboard(input);
    expect(hasil.map((r) => r.studentId)).toEqual(['a', 'b']);
    expect(input.map((r) => r.studentId)).toEqual(['b', 'a']);
  });
});

describe('CbtService.leaderboard — seri dipecah waktu pengumpulan', () => {
  it('mengembalikan satu baris per peserta dengan urutan seri dari waktu terbaik', async () => {
    const { db } = mockDb([
      [], // settleDue: tidak ada percobaan kedaluwarsa
      [
        {
          score: 80,
          bestAt: new Date('2027-01-01T10:00:00Z'),
          isSelf: false,
          studentId: 'b',
        },
        {
          score: 90,
          bestAt: new Date('2027-01-01T12:00:00Z'),
          isSelf: false,
          studentId: 'c',
        },
        {
          score: 80,
          bestAt: new Date('2027-01-01T09:00:00Z'),
          isSelf: true,
          studentId: 'saya',
        },
      ],
    ]);
    const service = new CbtService(db);

    const hasil = await service.leaderboard(PESERTA, 1);

    // Nilai seri 80: pengumpulan terbaik lebih awal ('saya' 09:00) di atas 'b'.
    // Bentuk respons tetap `{ score, isSelf }`; `bestAt` tidak bocor ke klien.
    expect(hasil).toEqual([
      { score: 90, isSelf: false },
      { score: 80, isSelf: true },
      { score: 80, isSelf: false },
    ]);
    expect(Object.keys(hasil[0])).toEqual(['score', 'isSelf']);
  });

  it('query memilih bestAt paling awal dan mengurutkan berdasarkan nilai lalu bestAt', async () => {
    const { db, selects, wheres, orders } = mockDb([[], []]);
    const service = new CbtService(db);

    await service.leaderboard(PESERTA, 1);

    const sql = new PgDialect();
    // Kolom mentah (`attempts.studentId`) harus lewat `getSQL()` dulu agar
    // menjadi AST SQL yang bisa dirender dialek.
    const teks = (nilai: unknown) =>
      sql
        .sqlToQuery(
          (nilai as { getSQL?: () => SQL }).getSQL?.() ?? (nilai as SQL),
        )
        .sql.replace(/\s+/g, ' ');

    // Kolom bestAt: min(submitted_at) percobaan bernilai terbaik saja.
    expect(teks(selects[1].bestAt)).toBe('min("cbt_attempts"."submitted_at")');

    // Hanya percobaan yang nilai akhirnya sama dengan nilai terbaik peserta itu
    // (pada paket + jenjang yang sama) yang ikut dihitung waktu pengumpulannya.
    const where = teks(wheres[1]);
    expect(where).toContain(
      '(select max(b.final_score) from "cbt_attempts" as b where b.student_id = "cbt_attempts"."student_id" and b.tryout_id = "cbt_attempts"."tryout_id" and b.level = "cbt_attempts"."level" and b.final_score is not null)',
    );
    expect(where).toContain('"cbt_attempts"."tryout_id" =');
    expect(where).toContain('"cbt_attempts"."level" =');

    // Urutan: nilai menurun lewat `desc(max(final_score))`, lalu bestAt
    // menaik (waktu pengumpulan terbaik paling awal di atas), lalu studentId.
    expect((orders[1] as unknown[]).map(teks)).toEqual([
      'max("cbt_attempts"."final_score") desc',
      'min("cbt_attempts"."submitted_at")',
      '"cbt_attempts"."student_id"',
    ]);
  });
});

describe('aturan penilaian v1 (ADR-0003) — nilai tidak berubah saat diselesaikan', () => {
  /** Paket dua soal: pilihan ganda berbobot 1 dan pilihan majemuk berbobot 2. */
  const PAKET: Exam = {
    title: 'Tryout Aturan v1',
    durationMinutes: 30,
    timer: 'package',
    autoAdvance: false,
    sections: [
      {
        title: 'Penalaran',
        durationMinutes: 30,
        questions: [
          {
            type: 'multiple_choice',
            prompt: 'Hasil 2 + 2',
            options: ['3', '4'],
            correctIndex: 1,
            weight: 1,
          },
          {
            type: 'multiple_select',
            prompt: 'Pilih bilangan prima',
            options: ['2', '4', '3'],
            correctIndices: [0, 2],
            weight: 2,
          },
        ],
      },
    ],
  };

  const percobaan = (over: Partial<Attempt>): Attempt => ({
    id: 'a1',
    studentId: 'saya',
    tryoutId: 1,
    level: 'SMA',
    exam: PAKET,
    answers: {},
    essayScores: {},
    section: 0,
    revision: 0,
    startedAt: new Date('2027-01-01T08:00:00Z'),
    deadline: new Date('2027-01-01T08:30:00Z'),
    submittedAt: null,
    finalScore: null,
    ...over,
  });

  /**
   * Transaksi semu: `select` mengembalikan baris percobaan yang disiapkan,
   * `update` mengembalikan baris hasilnya. Tanpa INSERT esai karena paket di
   * sini tidak punya soal esai.
   */
  function mockTx(row: Attempt) {
    const select = () => {
      const builder = {
        from: () => builder,
        where: () => builder,
        orderBy: () => builder,
        for: () => Promise.resolve([row]),
      };
      return builder;
    };
    const tx = {
      select,
      update: () => ({
        set: (values: Partial<Attempt>) => ({
          where: () => ({
            returning: () => Promise.resolve([{ ...row, ...values }]),
          }),
        }),
      }),
      insert: () => ({ values: () => Promise.resolve([]) }),
    };
    return {
      db: {
        transaction: <T>(cb: (tx: unknown) => T) => cb(tx),
      } as unknown as DrizzleDB,
    };
  }

  const peserta = { id: 'saya', level: 'SMA' };

  it('multiple_select tanpa nilai parsial dan tanpa nilai minus: [0,2] penuh, [0] nol, nilai lain utuh', async () => {
    const benar = await new CbtService(
      mockTx(percobaan({ answers: { 1: 1, 2: [0, 2] } })).db,
    ).submit(peserta, 'a1', 0);
    // 1 + 2 dari 3 bobot = 100.
    expect(benar.finalScore).toBe(100);

    const parsial = await new CbtService(
      mockTx(percobaan({ answers: { 1: 1, 2: [0] } })).db,
    ).submit(peserta, 'a1', 0);
    // Bobot 1 dari 3 → 33: pilihan majemuk kurang satu kunci bernilai 0, bukan
    // sebagian, dan soal yang salah tidak mengurangi poin soal yang benar.
    expect(parsial.finalScore).toBe(33);
  });

  it('selesai otomatis karena batas waktu memakai nilai dan waktu akhir yang sama dengan submit', async () => {
    // Batas waktu 08:30 sudah lewat saat dibaca; waktu akhir semula dipakai.
    const row = percobaan({
      answers: { 1: 1, 2: [0] },
      deadline: new Date('2027-01-01T08:30:00Z'),
    });
    const lewat = await new CbtService(mockTx(row).db).read(peserta, 'a1');
    const manual = await new CbtService(
      mockTx(percobaan({ answers: { 1: 1, 2: [0] } })).db,
    ).submit(peserta, 'a1', 0);
    expect(lewat.finalScore).toBe(33);
    expect(lewat.finalScore).toBe(manual.finalScore);
    expect(lewat.submittedAt).toEqual(new Date('2027-01-01T08:30:00Z'));
    expect(lewat.status).toBe('final');
  });
});

describe('recordEssayScore — pengajar menetapkan poin esai, nilai final dihitung ulang (ADR-0003)', () => {
  /** Paket satu soal objektif (bobot 1) dan satu esai (bobot 4). */
  const PAKET_ESAI: Exam = {
    title: 'Tryout Esai',
    durationMinutes: 30,
    timer: 'package',
    autoAdvance: false,
    sections: [
      {
        title: 'Penalaran',
        durationMinutes: 30,
        questions: [
          {
            type: 'multiple_choice',
            prompt: 'Hasil 2 + 2',
            options: ['3', '4'],
            correctIndex: 1,
            weight: 1,
          },
          { type: 'essay', prompt: 'Jelaskan genap.', weight: 4 },
        ],
      },
    ],
  };

  /** Percobaan yang sudah dikumpulkan dengan esai belum dinilai. */
  const selesai = (): Attempt => ({
    id: 'a-esai',
    studentId: 'saya',
    tryoutId: 1,
    level: 'SMA',
    exam: PAKET_ESAI,
    answers: { 1: 1, 2: 'Nol habis dibagi dua.' },
    essayScores: {},
    section: 0,
    revision: 2,
    startedAt: new Date('2027-01-01T08:00:00Z'),
    deadline: null,
    submittedAt: new Date('2027-01-01T08:20:00Z'),
    finalScore: null,
  });

  function mockTx(row: Attempt) {
    const select = () => {
      const builder = {
        from: () => builder,
        where: () => builder,
        for: () => Promise.resolve([row]),
      };
      return builder;
    };
    const tx = {
      select,
      update: () => ({
        set: (values: Partial<Attempt>) => ({
          where: () => ({
            returning: () => Promise.resolve([{ ...row, ...values }]),
          }),
        }),
      }),
    };
    return {
      db: {
        transaction: <T>(cb: (tx: unknown) => T) => cb(tx),
      } as unknown as DrizzleDB,
    };
  }

  const peserta = { id: 'saya', level: 'SMA' };

  it('poin esai masuk ke nilai final: 1 dari 1 objektif + 3 dari 4 esai = 80', async () => {
    const hasil = await new CbtService(mockTx(selesai()).db).recordEssayScore(
      'a-esai',
      2,
      3,
    );
    // 4 dari 5 bobot (1 + 3) → 80; status final karena tidak ada lagi yang pending.
    expect(hasil).toMatchObject({ status: 'final', finalScore: 80 });
  });

  it('menolak poin di luar rentang bobot esai (0..weight) dengan 400', async () => {
    const service = new CbtService(mockTx(selesai()).db);
    await expect(service.recordEssayScore('a-esai', 2, 5)).rejects.toThrow(
      'Nilai esai tidak valid.',
    );
    await expect(service.recordEssayScore('a-esai', 2, -1)).rejects.toThrow(
      'Nilai esai tidak valid.',
    );
    // Soal bukan esai tidak bisa diberi poin esai.
    await expect(service.recordEssayScore('a-esai', 1, 1)).rejects.toThrow(
      'Nilai esai tidak valid.',
    );
  });

  it('percobaan dengan esai belum dinilai tidak muncul di leaderboard (final_score masih null)', async () => {
    const { db, wheres } = mockDb([[], []]);
    await new CbtService(db).leaderboard(peserta, 1);
    const sql = new PgDialect();
    const where = sql.sqlToQuery(wheres[1] as SQL).sql.replace(/\s+/g, ' ');
    expect(where).toContain('"cbt_attempts"."final_score" is not null');
  });
});
