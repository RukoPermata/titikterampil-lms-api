import type { DrizzleDB } from '../../database/database.module';
import { UsersService } from './users.service';

/** Helper mock untuk rantai select().from() yang mengembalikan satu baris agregat. */
function mockAggregate(hasil: unknown[]) {
  return { from: jest.fn().mockResolvedValue(hasil) };
}

describe('UsersService.getAdminSummary', () => {
  it('menyusun sebelas angka ringkasan dari empat agregasi database', async () => {
    const select = jest
      .fn()
      .mockReturnValueOnce(
        mockAggregate([
          {
            totalUsers: 12,
            totalStudents: 8,
            totalTeachers: 3,
            totalAdmins: 1,
            activeMembers: 5,
          },
        ]),
      )
      .mockReturnValueOnce(
        mockAggregate([
          {
            totalPackages: 7,
            publishedPackages: 4,
            unclassifiedPackages: 1,
          },
        ]),
      )
      .mockReturnValueOnce(mockAggregate([{ pendingEssays: 2 }]))
      .mockReturnValueOnce(
        // `sum()` bigint dibaca driver pg sebagai string; diubah ke angka di
        // layanan.
        mockAggregate([{ estimatedRevenue: '150000', pendingTransactions: 3 }]),
      );
    const db = { select } as unknown as DrizzleDB;
    const service = new UsersService(db);

    await expect(service.getAdminSummary()).resolves.toEqual({
      status: 'success',
      data: {
        totalUsers: 12,
        totalStudents: 8,
        totalTeachers: 3,
        totalAdmins: 1,
        activeMembers: 5,
        totalPackages: 7,
        publishedPackages: 4,
        unclassifiedPackages: 1,
        estimatedRevenue: 150000,
        pendingTransactions: 3,
        pendingEssays: 2,
      },
    });
    expect(select).toHaveBeenCalledTimes(4);
  });

  it('mengambil pendapatan dan transaksi menunggu dari agregasi transaksi (#41)', async () => {
    const select = jest
      .fn()
      .mockReturnValueOnce(mockAggregate([]))
      .mockReturnValueOnce(mockAggregate([]))
      .mockReturnValueOnce(mockAggregate([]))
      .mockReturnValueOnce(
        mockAggregate([{ estimatedRevenue: '425000', pendingTransactions: 6 }]),
      );
    const db = { select } as unknown as DrizzleDB;
    const service = new UsersService(db);

    const hasil = await service.getAdminSummary();

    // Angka teragregasi diteruskan apa adanya, tidak tertimpa nol bawaan.
    expect(hasil.data.estimatedRevenue).toBe(425000);
    expect(hasil.data.pendingTransactions).toBe(6);
    // Angka lain tetap dari agregasinya sendiri (nol di sini).
    expect(hasil.data.pendingEssays).toBe(0);
    expect(hasil.data.totalUsers).toBe(0);
    expect(select).toHaveBeenCalledTimes(4);
  });

  it('pendapatan besar (di atas batas int4) tetap berupa angka, bukan string dari bigint', async () => {
    const select = jest
      .fn()
      .mockReturnValueOnce(mockAggregate([]))
      .mockReturnValueOnce(mockAggregate([]))
      .mockReturnValueOnce(mockAggregate([]))
      .mockReturnValueOnce(
        mockAggregate([
          { estimatedRevenue: '5000000000', pendingTransactions: 0 },
        ]),
      );
    const db = { select } as unknown as DrizzleDB;
    const service = new UsersService(db);

    const hasil = await service.getAdminSummary();

    expect(hasil.data.estimatedRevenue).toBe(5000000000);
    expect(typeof hasil.data.estimatedRevenue).toBe('number');
  });

  it('memakai angka nol saat agregasi tidak mengembalikan baris', async () => {
    const select = jest.fn().mockReturnValue(mockAggregate([]));
    const db = { select } as unknown as DrizzleDB;
    const service = new UsersService(db);

    const hasil = await service.getAdminSummary();

    expect(hasil.status).toBe('success');
    expect(Object.values(hasil.data)).toEqual(Array(11).fill(0));
    for (const nilai of Object.values(hasil.data)) {
      expect(Number.isFinite(nilai)).toBe(true);
      expect(nilai).toBeGreaterThanOrEqual(0);
    }
    expect(select).toHaveBeenCalledTimes(4);
  });
});
