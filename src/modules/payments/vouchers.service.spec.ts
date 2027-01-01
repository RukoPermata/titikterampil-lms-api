import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { DrizzleDB } from '../../database/database.module';
import { VouchersService } from './vouchers.service';

function mockSelectWhereLimit(rows: unknown[]) {
  return {
    from: jest.fn().mockReturnValue({
      where: jest.fn().mockReturnValue({
        limit: jest.fn().mockResolvedValue(rows),
      }),
    }),
  };
}

function mockSelectOrderBy(rows: unknown[]) {
  return {
    from: jest.fn().mockReturnValue({
      orderBy: jest.fn().mockResolvedValue(rows),
    }),
  };
}

describe('VouchersService', () => {
  it('berhasil membuat voucher baru dan menormalisasi kode ke huruf kapital', async () => {
    const createdRow = {
      id: '11111111-1111-4111-8111-111111111111',
      code: 'PROMO2026',
      title: 'Promo Tryout Gratis',
      quota: 50,
      usedCount: 0,
      validUntil: '2026-12-31',
      applicablePackages: ['all'],
      status: 'Aktif',
    };

    const db = {
      select: jest.fn().mockReturnValue(mockSelectWhereLimit([])),
      insert: jest.fn().mockReturnValue({
        values: jest.fn().mockReturnValue({
          returning: jest.fn().mockResolvedValue([createdRow]),
        }),
      }),
    } as unknown as DrizzleDB;

    const service = new VouchersService(db);
    const result = await service.create({
      code: ' promo2026 ',
      title: ' Promo Tryout Gratis ',
      quota: 50,
      validUntil: '2026-12-31',
      applicablePackages: ['all'],
    });

    expect(result.code).toBe('PROMO2026');
    expect(result.status).toBe('Aktif');
  });

  it('menolak pembuatan voucher jika kode sudah terdaftar', async () => {
    const db = {
      select: jest
        .fn()
        .mockReturnValue(mockSelectWhereLimit([{ id: 'existing' }])),
    } as unknown as DrizzleDB;

    const service = new VouchersService(db);
    await expect(
      service.create({
        code: 'TRYOUTGRATIS',
        title: 'Promo Duplikat',
        quota: 10,
        validUntil: '2026-12-31',
        applicablePackages: ['all'],
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('menolak tanggal kalender tidak valid dan gabungan all dengan paket spesifik', async () => {
    const service = new VouchersService({} as unknown as DrizzleDB);

    await expect(
      service.create({
        code: 'BADDATE',
        title: 'Tanggal Salah',
        quota: 10,
        validUntil: '2026-02-31',
        applicablePackages: ['all'],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.create({
        code: 'MIXPkg',
        title: 'Paket Campur',
        quota: 10,
        validUntil: '2026-12-31',
        applicablePackages: ['all', '1'],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('menolak update kuota lebih kecil dari jumlah penukaran saat ini', async () => {
    const existing = {
      id: '11111111-1111-4111-8111-111111111111',
      code: 'PROMO2026',
      title: 'Promo',
      quota: 20,
      usedCount: 15,
      validUntil: '2026-12-31',
      applicablePackages: ['all'],
      status: 'Aktif',
    };
    const db = {
      select: jest.fn().mockReturnValue(mockSelectWhereLimit([existing])),
    } as unknown as DrizzleDB;

    const service = new VouchersService(db);
    await expect(service.update(existing.id, { quota: 10 })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('melempar NotFoundException saat findOne atau remove tidak menemukan voucher', async () => {
    const db = {
      select: jest.fn().mockReturnValue(mockSelectWhereLimit([])),
    } as unknown as DrizzleDB;

    const service = new VouchersService(db);
    await expect(
      service.findOne('11111111-1111-4111-8111-111111111111'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.remove('11111111-1111-4111-8111-111111111111'),
    ).rejects.toThrow(NotFoundException);
  });

  it('memfilter daftar voucher berdasarkan q, status, code, dan tryoutId', async () => {
    const rows = [
      {
        id: '1',
        code: 'TRYOUTGRATIS',
        title: 'Promo Bulanan',
        quota: 100,
        usedCount: 10,
        validUntil: '2026-12-31',
        applicablePackages: ['1', '2'],
        status: 'Aktif',
      },
      {
        id: '2',
        code: 'ALLACCESS',
        title: 'Semua Paket',
        quota: 50,
        usedCount: 50,
        validUntil: '2026-11-30',
        applicablePackages: ['all'],
        status: 'Habis',
      },
    ];
    const db = {
      select: jest.fn().mockReturnValue(mockSelectOrderBy(rows)),
    } as unknown as DrizzleDB;

    const service = new VouchersService(db);
    expect(await service.findAll({ q: 'bulanan' })).toHaveLength(1);
    expect(await service.findAll({ status: 'Habis' })).toHaveLength(1);
    expect(await service.findAll({ code: 'allaccess' })).toHaveLength(1);
    expect(await service.findAll({ tryoutId: '2' })).toHaveLength(2);
    expect(await service.findAll({ tryoutId: '99' })).toHaveLength(1);
  });
});

/**
 * Builder `select` yang hanya melayani `where(...).limit(1)`: dipakai `redeem`
 * untuk membaca satu voucher berdasarkan kode.
 */
function selectVoucher(rows: unknown[]) {
  return {
    from: jest.fn().mockReturnValue({
      where: jest.fn().mockReturnValue({
        limit: jest.fn().mockResolvedValue(rows),
      }),
    }),
  };
}

/**
 * Mock `update` untuk penukaran: mencatat `set`/`where` dan mengembalikan
 * `returning` yang ditentukan (satu baris bila penukaran menang, kosong bila
 * UPDATE bersyarat tidak mengenai baris — mis. kalah balapan kuota).
 */
function updateReturns(rows: unknown[]) {
  const where = jest.fn().mockReturnValue({
    returning: jest.fn().mockResolvedValue(rows),
  });
  const set = jest.fn().mockReturnValue({ where });
  return { update: jest.fn().mockReturnValue({ set }), set, where };
}

const VOUCHER_ID = '11111111-1111-4111-8111-111111111111';
// Jauh di depan tanggal hari ini supaya tes tidak bergantung jam dinding.
const BELUM_KEDALUWARSA = '2099-12-31';

function voucherAktif(overrides: Record<string, unknown> = {}) {
  return {
    id: VOUCHER_ID,
    code: 'PROMO2026',
    title: 'Promo Tryout Gratis',
    quota: 2,
    usedCount: 0,
    validUntil: BELUM_KEDALUWARSA,
    applicablePackages: ['all'],
    status: 'Aktif',
    ...overrides,
  };
}

/**
 * Potongan teks SQL dari objek Drizzle (mis. `sql\`...\``), dikumpulkan dari
 * properti `value`/`queryChunks` tanpa menjelajahi tabel yang siklik. Dipakai
 * untuk memastikan penjaga kuota benar-benar ada di WHERE UPDATE, bukan hanya
 * di pemeriksaan awal.
 */
function sqlText(value: unknown): string {
  const teks: string[] = [];
  const dilihat = new Set<unknown>();
  const jelajah = (node: unknown): void => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      teks.push(node);
      return;
    }
    if (typeof node !== 'object' || dilihat.has(node)) return;
    dilihat.add(node);
    if (Array.isArray(node)) {
      node.forEach(jelajah);
      return;
    }
    const potongan = node as {
      value?: unknown;
      name?: unknown;
      queryChunks?: unknown;
    };
    jelajah(potongan.value);
    // Kolom Drizzle membawa nama kolom di `name` (mis. `used_count`).
    if (typeof potongan.name === 'string') teks.push(potongan.name);
    jelajah(potongan.queryChunks);
  };
  jelajah(value);
  return teks.join(' ');
}

describe('VouchersService.redeem', () => {
  it('menukar voucher: memotong used_count sekali lewat UPDATE bersyarat used_count < quota', async () => {
    const sebelum = voucherAktif();
    const sesudah = voucherAktif({ usedCount: 1 });
    const { update, set, where } = updateReturns([sesudah]);
    const db = {
      select: jest.fn().mockReturnValue(selectVoucher([sebelum])),
      update,
    } as unknown as DrizzleDB;
    const service = new VouchersService(db);

    const hasil = await service.redeem('promo2026');

    expect(update).toHaveBeenCalledTimes(1);
    // Pemotongan dilakukan database (`used_count + 1`), bukan dari angka di
    // memori — tidak ada baca-lalu-tulis untuk kuota.
    const setArg = set.mock.calls[0][0] as Record<string, unknown>;
    const incrementText = sqlText(setArg.usedCount).replace(/\s+/g, ' ').trim();
    expect(incrementText).toBe('used_count + 1');
    // Penjaga kuota ada di WHERE UPDATE, bukan hanya di pemeriksaan awal.
    const whereText = sqlText(where.mock.calls[0][0]).replace(/\s+/g, ' ');
    expect(whereText).toContain('used_count < ');
    expect(whereText).toContain("= 'Aktif'");
    expect(hasil).toMatchObject({
      message: 'Voucher "PROMO2026" berhasil ditukarkan.',
      data: { code: 'PROMO2026', usedCount: 1, status: 'Aktif' },
    });
  });

  it('menormalisasi kode (trim + huruf kapital) sebelum mencari voucher', async () => {
    const { update } = updateReturns([voucherAktif({ usedCount: 1 })]);
    const select = jest.fn().mockReturnValue(selectVoucher([voucherAktif()]));
    const db = { select, update } as unknown as DrizzleDB;
    const service = new VouchersService(db);

    await service.redeem('  promo2026 ');

    expect(select).toHaveBeenCalledTimes(1);
  });

  it('penukaran yang menghabiskan kuota menandai voucher Habis dalam UPDATE yang sama', async () => {
    const { update, set } = updateReturns([
      voucherAktif({ usedCount: 2, quota: 2, status: 'Habis' }),
    ]);
    const db = {
      select: jest
        .fn()
        .mockReturnValue(
          selectVoucher([voucherAktif({ usedCount: 1, quota: 2 })]),
        ),
      update,
    } as unknown as DrizzleDB;
    const service = new VouchersService(db);

    const hasil = await service.redeem('PROMO2026');

    const setArg = set.mock.calls[0][0] as Record<string, unknown>;
    expect(sqlText(setArg.status)).toContain('case when ');
    expect(sqlText(setArg.status)).toContain('then ');
    expect(sqlText(setArg.status)).toContain('Habis');
    expect(hasil.data).toMatchObject({ usedCount: 2, status: 'Habis' });
  });

  it('menolak voucher yang kuotanya sudah habis (status Habis atau used_count = quota)', async () => {
    for (const voucher of [
      voucherAktif({ usedCount: 2, quota: 2, status: 'Habis' }),
      // Status belum sempat ditandai Habis, tetapi kuota sudah terpakai penuh.
      voucherAktif({ usedCount: 5, quota: 5, status: 'Aktif' }),
    ]) {
      const { update } = updateReturns([]);
      const db = {
        select: jest.fn().mockReturnValue(selectVoucher([voucher])),
        update,
      } as unknown as DrizzleDB;
      const service = new VouchersService(db);

      await expect(service.redeem('PROMO2026')).rejects.toThrow(
        new ConflictException('Kuota voucher "PROMO2026" sudah habis.'),
      );
      // Tidak ada UPDATE yang dijalankan untuk voucher yang sudah ludes.
      expect(update).not.toHaveBeenCalled();
    }
  });

  it('menolak voucher yang masa berlakunya sudah lewat', async () => {
    const { update } = updateReturns([]);
    const db = {
      select: jest
        .fn()
        .mockReturnValue(
          selectVoucher([voucherAktif({ validUntil: '2020-01-01' })]),
        ),
      update,
    } as unknown as DrizzleDB;
    const service = new VouchersService(db);

    await expect(service.redeem('PROMO2026')).rejects.toThrow(
      new ConflictException(
        'Masa berlaku voucher "PROMO2026" telah kedaluwarsa (2020-01-01).',
      ),
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('menolak voucher Nonaktif', async () => {
    const { update } = updateReturns([]);
    const db = {
      select: jest
        .fn()
        .mockReturnValue(selectVoucher([voucherAktif({ status: 'Nonaktif' })])),
      update,
    } as unknown as DrizzleDB;
    const service = new VouchersService(db);

    await expect(service.redeem('PROMO2026')).rejects.toThrow(
      new ConflictException('Voucher "PROMO2026" saat ini tidak aktif.'),
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('kode yang tidak dikenal ditolak 404', async () => {
    const db = {
      select: jest.fn().mockReturnValue(selectVoucher([])),
    } as unknown as DrizzleDB;
    const service = new VouchersService(db);

    await expect(service.redeem('tidakada')).rejects.toThrow(
      new NotFoundException('Kode voucher "TIDAKADA" tidak ditemukan.'),
    );
  });

  it('kode kosong ditolak 400 tanpa menyentuh database', async () => {
    const db = { select: jest.fn() } as unknown as DrizzleDB;
    const service = new VouchersService(db);

    await expect(service.redeem('   ')).rejects.toThrow(BadRequestException);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('balapan kuota: penukaran yang kalah (UPDATE bersyarat mengenai nol baris) ditolak 409', async () => {
    // Sisa kuota satu. Dua penukaran bersamaan sama-sama lolos pemeriksaan
    // awal (used_count=1, quota=2); yang pertama memenangkan UPDATE
    // `... WHERE used_count < quota`, yang kedua mengenai nol baris.
    const sisaSatu = voucherAktif({ quota: 2, usedCount: 1 });
    const { update } = updateReturns([]);
    const db = {
      select: jest.fn().mockReturnValue(selectVoucher([sisaSatu])),
      update,
    } as unknown as DrizzleDB;
    const service = new VouchersService(db);

    await expect(service.redeem('PROMO2026')).rejects.toThrow(
      ConflictException,
    );
    // UPDATE memang dicoba sekali; penolakannya datang dari syarat di WHERE.
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('voucher yang masa berlakunya hari ini masih sah; kemarin sudah kedaluwarsa', async () => {
    const hariIni = new Date().toISOString().slice(0, 10);
    const kemarin = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

    const aktifHariIni = voucherAktif({ validUntil: hariIni });
    const { update } = updateReturns([{ ...aktifHariIni, usedCount: 1 }]);
    const serviceHariIni = new VouchersService({
      select: jest.fn().mockReturnValue(selectVoucher([aktifHariIni])),
      update,
    } as unknown as DrizzleDB);
    await expect(serviceHariIni.redeem('PROMO2026')).resolves.toMatchObject({
      message: expect.stringContaining('berhasil ditukarkan'),
    });

    const habisKemarin = voucherAktif({ validUntil: kemarin });
    const serviceKemarin = new VouchersService({
      select: jest.fn().mockReturnValue(selectVoucher([habisKemarin])),
      update: jest.fn(),
    } as unknown as DrizzleDB);
    await expect(serviceKemarin.redeem('PROMO2026')).rejects.toThrow(
      /kedaluwarsa/,
    );
  });

  it('kedua penukaran yang bersamaan: hanya satu yang mendapat kuota saat sisa satu', async () => {
    // Mock meniru UPDATE bersyarat: baris hanya naik bila `used_count <
    // quota` (penjagaan sesungguhnya ada di WHERE, diuji di atas lewat teks
    // SQL). Dua pemanggil bersamaan berbagi baris yang sama, jadi hanya satu
    // yang berhasil.
    const baris = voucherAktif({ quota: 1, usedCount: 0 });
    let kuotaTerpakai = baris.usedCount;
    const set = jest.fn().mockReturnValue({
      where: jest.fn().mockReturnValue({
        returning: jest.fn().mockImplementation(() => {
          if (kuotaTerpakai >= baris.quota) return Promise.resolve([]);
          kuotaTerpakai += 1;
          return Promise.resolve([
            { ...baris, usedCount: kuotaTerpakai, status: 'Habis' },
          ]);
        }),
      }),
    });
    const db = {
      select: jest.fn().mockReturnValue(selectVoucher([baris])),
      update: jest.fn().mockReturnValue({ set }),
    } as unknown as DrizzleDB;
    const service = new VouchersService(db);

    const hasil = await Promise.allSettled([
      service.redeem('PROMO2026'),
      service.redeem('PROMO2026'),
    ]);

    const sukses = hasil.filter((h) => h.status === 'fulfilled');
    const gagal = hasil.filter((h) => h.status === 'rejected');
    expect(sukses).toHaveLength(1);
    expect(gagal).toHaveLength(1);
    expect((gagal[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );
    expect(kuotaTerpakai).toBe(1);
  });
});
