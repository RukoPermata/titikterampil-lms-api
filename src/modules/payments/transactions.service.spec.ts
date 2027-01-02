import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { DrizzleDB } from '../../database/database.module';
import { TransactionsService } from './transactions.service';

const SISWA = { id: '11111111-1111-4111-8111-111111111111', role: 'student' };
const ADMIN = { id: '99999999-9999-4999-8999-999999999999', role: 'admin' };
const TRX_ID = '22222222-2222-4222-8222-222222222222';

const TRYOUT_BERBAYAR = { id: 1, price: 35000, isFree: false, status: 'published' };

const barisMentah = (status = 'Menunggu') => ({
  id: TRX_ID,
  studentId: SISWA.id,
  tryoutId: 1,
  amount: 35000,
  paymentMethod: 'GoPay / QRIS',
  status,
  confirmedAt: null,
  confirmedBy: null,
  provider: null,
  externalId: null,
  note: null,
  createdAt: new Date('2027-01-02T00:00:00Z'),
  updatedAt: new Date('2027-01-02T00:00:00Z'),
});

/** Builder `select` minimal; `orderBy` bisa di-`limit(1)` maupun di-await. */
function chain(rows: unknown[]) {
  const builder: Record<string, unknown> = {
    from: () => builder,
    innerJoin: () => builder,
    where: () => builder,
    orderBy: () => ({
      limit: () => Promise.resolve(rows),
      then: (resolve: (value: unknown) => unknown) => resolve(rows),
    }),
    limit: () => Promise.resolve(rows),
  };
  return builder;
}

const selectRows = (rows: unknown[]) => jest.fn(() => chain(rows));

/**
 * Rantai `select` berbeda per panggilan: `create` membaca peserta, paket,
 * transaksi terakhir, lalu `findOne`; `findAll` hanya satu query.
 */
function selectSequence(...hasil: unknown[][]) {
  const sisa = [...hasil];
  return jest.fn(() => chain(sisa.shift() ?? []));
}

/**
 * `create` menjalankan cek-lalu-INSERT di dalam `db.transaction` dengan kunci
 * advisory; mock meneruskan `tx` dengan `select`/`insert` milik `db` plus
 * `execute` yang mencatat perintah kunci.
 */
function denganTransaksi(
  db: { select: unknown; insert?: unknown },
  execute = jest.fn().mockResolvedValue([]),
) {
  const tx = { select: db.select, insert: db.insert, execute };
  return {
    ...db,
    execute,
    transaction: jest.fn(async (action: (tx: unknown) => Promise<unknown>) =>
      action(tx),
    ),
  } as unknown as DrizzleDB & { transaction: jest.Mock; execute: jest.Mock };
}

const barisTransaksi = (status = 'Menunggu') => ({
  transaction: barisMentah(status),
  studentName: 'Budi Santoso',
  packageTitle: 'Tryout Matematika SMA',
});

function buat(hasil: unknown[][], insert?: jest.Mock) {
  const db = denganTransaksi({
    select: selectSequence(...hasil),
    insert:
      insert ??
      jest.fn(() => ({
        values: jest.fn(() => ({
          returning: jest.fn().mockResolvedValue([{ id: TRX_ID }]),
        })),
      })),
  });
  return { db, service: new TransactionsService(db), insert };
}

describe('TransactionsService.create', () => {
  it('peserta membuat transaksi Menunggu untuk paket berbayar; nominal dari harga paket di server', async () => {
    const { service } = buat([
      [{ role: 'student' }],
      [TRYOUT_BERBAYAR],
      [],
      [barisTransaksi()],
    ]);

    const hasil = await service.create(
      { tryoutId: 1, paymentMethod: ' GoPay / QRIS ' },
      SISWA,
    );

    expect(hasil).toMatchObject({
      id: TRX_ID,
      status: 'Menunggu',
      amount: 35000,
      paymentMethod: 'GoPay / QRIS',
      studentName: 'Budi Santoso',
      packageTitle: 'Tryout Matematika SMA',
    });
    expect(hasil.date).toBe('2027-01-02T00:00:00.000Z');
  });

  it('menolak peserta yang menyebut studentId lain (tidak bisa membeli untuk orang lain)', async () => {
    const service = new TransactionsService({} as DrizzleDB);

    await expect(
      service.create({ tryoutId: 1, studentId: ADMIN.id }, SISWA),
    ).rejects.toThrow(ForbiddenException);
  });

  it('admin boleh membuat transaksi atas nama peserta', async () => {
    const { service } = buat([
      [{ role: 'student' }],
      [TRYOUT_BERBAYAR],
      [],
      [barisTransaksi()],
    ]);

    const hasil = await service.create({ tryoutId: 1, studentId: SISWA.id }, ADMIN);

    expect(hasil.status).toBe('Menunggu');
  });

  it('paket gratis ditolak — tidak memerlukan transaksi', async () => {
    const { service } = buat([
      [{ role: 'student' }],
      [{ ...TRYOUT_BERBAYAR, price: 0, isFree: true }],
    ]);

    await expect(service.create({ tryoutId: 1 }, SISWA)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('paket draf ditolak sebagai tidak ditemukan (tidak bisa dibeli)', async () => {
    const { service } = buat([
      [{ role: 'student' }],
      [{ ...TRYOUT_BERBAYAR, status: 'draft' }],
    ]);

    await expect(service.create({ tryoutId: 1 }, SISWA)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('paket yang sudah dimiliki peserta ditolak 409', async () => {
    const { service } = buat([
      [{ role: 'student' }],
      [TRYOUT_BERBAYAR],
      [{ id: TRX_ID, status: 'Berhasil' }],
    ]);

    await expect(service.create({ tryoutId: 1 }, SISWA)).rejects.toThrow(
      ConflictException,
    );
  });

  it('checkout ulang memakai transaksi Menunggu yang sama, tidak menumpuk baris', async () => {
    const insert = jest.fn();
    const { service } = buat(
      [
        [{ role: 'student' }],
        [TRYOUT_BERBAYAR],
        [{ id: TRX_ID, status: 'Menunggu' }],
        [barisTransaksi()],
      ],
      insert,
    );

    const hasil = await service.create({ tryoutId: 1 }, SISWA);

    expect(insert).not.toHaveBeenCalled();
    expect(hasil.id).toBe(TRX_ID);
  });

  it('cek-lalu-INSERT berjalan di bawah kunci advisory per peserta+paket (checkout bersamaan tidak menumpuk)', async () => {
    const { service, db } = buat([
      [{ role: 'student' }],
      [TRYOUT_BERBAYAR],
      [],
      [barisTransaksi()],
    ]);

    await service.create({ tryoutId: 1 }, SISWA);

    const perintah = JSON.stringify(db.execute.mock.calls[0][0], (_, v) => v);
    expect(perintah).toContain('pg_advisory_xact_lock');
  });
});

describe('TransactionsService.findAll — filter mengikuti transactionsQuery frontend', () => {
  const baris = (status: string, studentName: string, packageTitle: string) => ({
    transaction: barisMentah(status),
    studentName,
    packageTitle,
  });

  it('mengembalikan baris dengan nama peserta dan judul paket dari JOIN', async () => {
    const db = {
      select: selectRows([
        baris('Berhasil', 'Budi Santoso', 'Tryout Matematika SMA'),
        baris('Menunggu', 'Siti Rahmawati', 'Simulasi UTBK-SNBT'),
      ]),
    } as unknown as DrizzleDB;
    const service = new TransactionsService(db);

    const hasil = await service.findAll();

    expect(hasil).toHaveLength(2);
    expect(hasil[0]).toMatchObject({
      studentName: 'Budi Santoso',
      packageTitle: 'Tryout Matematika SMA',
      status: 'Berhasil',
    });
  });

  it('menolak status dan tryoutId yang tidak valid', async () => {
    const service = new TransactionsService({} as DrizzleDB);

    await expect(service.findAll({ status: 'Lunas' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.findAll({ tryoutId: 'abc' })).rejects.toThrow(
      BadRequestException,
    );
  });
});

describe('TransactionsService.update', () => {
  it('menolak menurunkan transaksi Berhasil ke status lain (paket yang sudah dibayar tidak dicabut)', async () => {
    const db = {
      select: selectRows([barisMentah('Berhasil')]),
    } as unknown as DrizzleDB;
    const service = new TransactionsService(db);

    await expect(
      service.update(TRX_ID, { status: 'Gagal' }, ADMIN),
    ).rejects.toThrow(ConflictException);
  });

  it('menetapkan catatan pada transaksi Menunggu tidak mengubah status', async () => {
    // `update` membaca baris mentah dulu, lalu `findOne` lewat JOIN.
    let join = false;
    const stored: Record<string, unknown> = { ...barisMentah('Menunggu') };
    const view = () => ({
      transaction: { ...stored },
      studentName: 'Budi Santoso',
      packageTitle: 'Tryout Matematika SMA',
    });
    const builder = {
      from: () => builder,
      innerJoin: () => {
        join = true;
        return builder;
      },
      where: () => builder,
      limit: () => Promise.resolve([join ? view() : stored]),
    };
    const set = jest.fn((perubahan: Record<string, unknown>) => {
      Object.assign(stored, perubahan);
      return {
        where: () => ({
          returning: () => Promise.resolve([{ id: TRX_ID }]),
        }),
      };
    });
    const db = {
      select: jest.fn(() => builder),
      update: () => ({ set }),
    } as unknown as DrizzleDB;
    const service = new TransactionsService(db);

    const hasil = await service.update(
      TRX_ID,
      { note: 'Nomor referensi 123' },
      ADMIN,
    );

    expect(hasil.status).toBe('Menunggu');
    expect(hasil.note).toBe('Nomor referensi 123');
  });

  it('UPDATE bersyarat: baris berubah di antara baca dan tulis → 409, bukan menimpa status', async () => {
    // Admin lain mengonfirmasi lebih dulu; UPDATE dengan syarat status lama
    // mengenai nol baris, jadi `Berhasil` tidak ditimpa menjadi `Gagal`.
    const stored: Record<string, unknown> = { ...barisMentah('Menunggu') };
    const builder = {
      from: () => builder,
      where: () => builder,
      limit: () => Promise.resolve([stored]),
    };
    const set = jest.fn().mockReturnValue({
      where: () => ({ returning: () => Promise.resolve([]) }),
    });
    const db = {
      select: jest.fn(() => builder),
      update: () => ({ set }),
    } as unknown as DrizzleDB;
    const service = new TransactionsService(db);

    await expect(
      service.update(TRX_ID, { status: 'Gagal' }, ADMIN),
    ).rejects.toThrow(
      'Transaksi berubah oleh proses lain. Muat ulang lalu coba lagi.',
    );
  });
});
