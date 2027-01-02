import { ForbiddenException } from '@nestjs/common';
import { CbtPackageProvider } from '../cbt/cbt-package.provider';
import type { DrizzleDB } from '../../database/database.module';
import { assertPackageAccess, isPaidPackage } from './entitlement';
import { TransactionsService } from './transactions.service';

/**
 * Gerbang hak akses paket berbayar (#39): paket berbayar terkunci sampai
 * transaksinya berstatus `Berhasil`, paket gratis selalu terbuka. Tes ini
 * memakai `CbtPackageProvider.loadAuthorizedExam` — jalur yang benar-benar
 * dipanggil `CbtService.start` — sehingga yang diuji adalah gerbang di jalur
 * mulai ujian, bukan salinan logikanya.
 */

const SISWA = { id: '11111111-1111-4111-8111-111111111111', level: 'SMA' };

const TRYOUT_GRATIS = {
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

const TRYOUT_BERBAYAR = { ...TRYOUT_GRATIS, price: 35000, isFree: false };

const SUBTES = [
  {
    id: 10,
    tryoutId: 1,
    title: 'Penalaran Umum',
    durationMinutes: 30,
    sortOrder: 1,
  },
];

const SOAL = [
  {
    subtestId: 10,
    id: 100,
    type: 'multiple_choice',
    prompt: 'Hasil 2 + 2 adalah…',
    options: ['3', '4'],
    correctIndex: 1,
    correctIndices: null,
    weight: 1,
    explanation: null,
  },
];

/**
 * `select` menjawab baris menurut urutan panggilan yang sama seperti
 * `CbtPackageProvider.loadAuthorizedExam`: tryout, profil, gerbang transaksi
 * (hanya untuk paket berbayar), subtes, lalu soal.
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

describe('Gerbang hak akses paket berbayar (#39)', () => {
  it('paket gratis terbuka tanpa transaksi dan tanpa query transaksi tambahan', async () => {
    const { tx, select } = mockTx([
      [TRYOUT_GRATIS],
      [{ grade: '12' }],
      SUBTES,
      SOAL,
    ]);

    const { exam } = await new CbtPackageProvider().loadAuthorizedExam(
      SISWA,
      1,
      tx as never,
    );

    expect(exam.sections[0].questions).toHaveLength(1);
    // Hanya tryout, profil, subtes, soal — gerbang tidak mengerjakan query
    // transaksi untuk paket gratis.
    expect(select).toHaveBeenCalledTimes(4);
  });

  it('paket berbayar terkunci (403) selama belum ada transaksi Berhasil', async () => {
    // Query gerbang mengembalikan kosong: tidak ada transaksi berstatus `Berhasil`.
    const { tx } = mockTx([[TRYOUT_BERBAYAR], [{ grade: '12' }], []]);

    await expect(
      new CbtPackageProvider().loadAuthorizedExam(SISWA, 1, tx as never),
    ).rejects.toThrow(ForbiddenException);
  });

  it('transaksi Berhasil membuka paket berbayar — percobaan bisa dimulai', async () => {
    const { tx } = mockTx([
      [TRYOUT_BERBAYAR],
      [{ grade: '12' }],
      [{ id: 'transaksi-terkonfirmasi' }],
      SUBTES,
      SOAL,
    ]);

    const { exam } = await new CbtPackageProvider().loadAuthorizedExam(
      SISWA,
      1,
      tx as never,
    );

    expect(exam.sections[0].questions[0]).toMatchObject({
      type: 'multiple_choice',
    });
  });

  it('harga > 0 dengan isFree true tetap dianggap berbayar; isFree false dengan harga 0 juga', () => {
    expect(isPaidPackage({ isFree: true, price: 1000 })).toBe(true);
    expect(isPaidPackage({ isFree: false, price: 0 })).toBe(true);
    expect(isPaidPackage({ isFree: true, price: 0 })).toBe(false);
  });
});

/**
 * `tx` minimal untuk `assertPackageAccess`: `select().from().where().limit()`
 * mengembalikan baris yang disiapkan.
 */
function txGerbang(rows: unknown[]) {
  const select = jest.fn(() => {
    const builder = {
      from: () => builder,
      where: () => builder,
      limit: jest.fn().mockResolvedValue(rows),
    };
    return builder;
  });
  return { tx: { select } as never, select };
}

describe('assertPackageAccess — aturan gerbang di satu tempat', () => {
  it('paket gratis lolos tanpa membaca tabel transaksi', async () => {
    const { tx, select } = txGerbang([]);

    await expect(
      assertPackageAccess(tx, SISWA.id, { id: 1, isFree: true, price: 0 }),
    ).resolves.toBeUndefined();
    expect(select).not.toHaveBeenCalled();
  });

  it('paket berbayar tanpa transaksi Berhasil ditolak dengan pesan yang jelas', async () => {
    const { tx } = txGerbang([]);

    await expect(
      assertPackageAccess(tx, SISWA.id, { id: 1, isFree: false, price: 35000 }),
    ).rejects.toThrow(
      'Paket berbayar belum dibayar. Transaksi untuk paket ini belum dikonfirmasi.',
    );
  });

  it('paket berbayar dengan transaksi Berhasil lolos', async () => {
    const { tx } = txGerbang([{ id: 'transaksi-terkonfirmasi' }]);

    await expect(
      assertPackageAccess(tx, SISWA.id, { id: 1, isFree: false, price: 35000 }),
    ).resolves.toBeUndefined();
  });
});

/**
 * Ujung-ke-ujung di layanan transaksi: transaksi baru dibuat berstatus
 * `Menunggu` (paket terkunci), lalu `confirm` mengubahnya menjadi `Berhasil`
 * (paket terbuka). Mock DB menyimpan satu baris transaksi di memori; `select`
 * mengembalikannya untuk `findOne`, `WHERE` status ikut memeriksa status.
 */
describe('TransactionsService.confirm — transaksi Menunggu menjadi Berhasil (#39)', () => {
  const ADMIN = {
    id: '99999999-9999-4999-8999-999999999999',
    role: 'admin',
  };
  const TRX_ID = '22222222-2222-4222-8222-222222222222';

  /** DB palsu berisi satu transaksi; `confirm` menulis perubahan ke baris itu. */
  function dbTransaksi(statusAwal: string) {
    const baris: Record<string, unknown> = {
      id: TRX_ID,
      studentId: SISWA.id,
      tryoutId: 1,
      amount: 35000,
      paymentMethod: 'GoPay / QRIS',
      status: statusAwal,
      confirmedAt: null,
      confirmedBy: null,
      provider: null,
      externalId: null,
      note: null,
      createdAt: new Date('2027-01-02T00:00:00Z'),
      updatedAt: new Date('2027-01-02T00:00:00Z'),
    };
    const view = () => ({
      transaction: baris,
      studentName: 'Budi Santoso',
      packageTitle: 'Tryout Matematika SMA',
    });
    const select = jest.fn(() => {
      // `confirm` membaca baris mentah (`select().from().where().limit()`),
      // `findOne` lewat JOIN (`...innerJoin(...).limit()`). Builder mengingat
      // apakah di-JOIN: baris mentah untuk gerbang, view untuk respons.
      let join = false;
      const builder = {
        from: () => builder,
        innerJoin: () => {
          join = true;
          return builder;
        },
        where: () => builder,
        orderBy: () => builder,
        limit: jest
          .fn()
          .mockImplementation(() => Promise.resolve([join ? view() : baris])),
      };
      return builder;
    });
    const update = jest.fn(() => ({
      set: (perubahan: Record<string, unknown>) => {
        Object.assign(baris, perubahan);
        return {
          where: () => ({
            returning: jest.fn().mockResolvedValue([baris]),
          }),
        };
      },
    }));
    const db = { select, update } as unknown as DrizzleDB;
    return { db, select, update, baris };
  }

  it('confirm menandai transaksi Berhasil dan mengisi confirmedAt + confirmedBy', async () => {
    const { db, baris } = dbTransaksi('Menunggu');
    const service = new TransactionsService(db);

    const hasil = await service.confirm(TRX_ID, ADMIN);

    expect(hasil.status).toBe('Berhasil');
    expect(hasil.confirmedBy).toBe(ADMIN.id);
    expect(hasil.confirmedAt).toBeInstanceOf(Date);
    // Satu UPDATE menulis status, jejak konfirmasi, dan waktu perubahan.
    expect(hasil.updatedAt).toBeInstanceOf(Date);
    expect(baris).toMatchObject({
      status: 'Berhasil',
      confirmedBy: ADMIN.id,
      confirmedAt: expect.any(Date),
    });
  });

  it('confirm idempoten: transaksi yang sudah Berhasil tidak ditulis ulang', async () => {
    const { db } = dbTransaksi('Berhasil');
    const service = new TransactionsService(db);

    const hasil = await service.confirm(TRX_ID, ADMIN);

    expect(hasil.status).toBe('Berhasil');
    // Tidak ada UPDATE untuk transaksi yang sudah dikonfirmasi.
    expect(
      (db as unknown as { update: jest.Mock }).update,
    ).not.toHaveBeenCalled();
  });

  it('transaksi Gagal atau Kedaluwarsa tidak dapat dikonfirmasi (409)', async () => {
    for (const status of ['Gagal', 'Kedaluwarsa']) {
      const { db } = dbTransaksi(status);
      const service = new TransactionsService(db);

      await expect(service.confirm(TRX_ID, ADMIN)).rejects.toThrow(
        `Transaksi berstatus ${status} tidak dapat dikonfirmasi.`,
      );
    }
  });
});
