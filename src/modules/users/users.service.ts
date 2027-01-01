import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import {
  essaySubmissionsTable,
  transactionsTable,
  tryoutsTable,
  usersTable,
} from '../../database/schema';

/**
 * Layanan manajemen pengguna & profil (PIC: Rayazka Aris & Kaisar Rayfa).
 * Cakupan UAS: CRUD pengguna admin, profil peserta, status Member, dan ringkasan eksekutif.
 */
@Injectable()
export class UsersService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  /** Mengembalikan status kesiapan kerangka modul users. */
  getModuleInfo() {
    return {
      module: 'users',
      owner: 'Rayazka Aris (103022400096) & Kaisar Rayfa (103022400110)',
      databaseConnected: Boolean(this.db),
    };
  }

  /**
   * Menyusun ringkasan eksekutif Dashboard Admin (Layar 22).
   * Kontrak keluaran mengikuti pemeriksaan pada klien admin frontend.
   *
   * Semua angka dihitung dari database (tidak ada nol yang ditulis tangan);
   * sumber tiap angka:
   * - `totalUsers`/`totalStudents`/`totalTeachers`/`totalAdmins`/`activeMembers`
   *   dari `users` (peran `student`/`teacher`/`admin`, member = peserta
   *   berstatus `isMember`).
   * - `totalPackages`/`publishedPackages`/`unclassifiedPackages` dari `tryouts`
   *   (`Terbit`, atau status masih kosong).
   * - `pendingEssays` dari `essay_submissions` berstatus selain `Selesai`.
   * - `estimatedRevenue` = jumlah `transactions.amount` yang berstatus
   *   `Berhasil` saja (#41): uang yang belum dikonfirmasi bukan pendapatan.
   *   Tanpa transaksi `Berhasil` hasilnya nol sungguhan, bukan angka palsu.
   * - `pendingTransactions` = banyak transaksi berstatus `Menunggu` (menunggu
   *   konfirmasi admin; `Gagal`/`Kedaluwarsa` tidak ikut dihitung).
   *
   * Agregasi `sum()` mengembalikan bigint yang oleh driver pg dibaca sebagai
   * string, jadi `estimatedRevenue` di-cast `::bigint` lalu diubah `Number()`
   * di sini (bukan `::int`: jumlah rupiah bisa melewati batas int4 2,1 miliar
   * dan `integer out of range` akan menjatuhkan seluruh dashboard). Hitungan
   * lain cukup `::int`; `coalesce(..., 0)` supaya himpunan kosong tidak
   * menghasilkan null.
   * @returns {Promise<Object>} Ringkasan berstatus success dengan sebelas angka.
   */
  async getAdminSummary() {
    const [userStats] = await this.db
      .select({
        totalUsers: sql<number>`count(*)::int`,
        totalStudents: sql<number>`count(*) filter (where ${usersTable.role} = 'student')::int`,
        totalTeachers: sql<number>`count(*) filter (where ${usersTable.role} = 'teacher')::int`,
        totalAdmins: sql<number>`count(*) filter (where ${usersTable.role} = 'admin')::int`,
        activeMembers: sql<number>`count(*) filter (where ${usersTable.role} = 'student' and ${usersTable.isMember} = true)::int`,
      })
      .from(usersTable);

    const [packageStats] = await this.db
      .select({
        totalPackages: sql<number>`count(*)::int`,
        publishedPackages: sql<number>`count(*) filter (where ${tryoutsTable.status} = 'Terbit')::int`,
        unclassifiedPackages: sql<number>`count(*) filter (where ${tryoutsTable.status} is null)::int`,
      })
      .from(tryoutsTable);

    const [essayStats] = await this.db
      .select({
        pendingEssays: sql<number>`count(*) filter (where ${essaySubmissionsTable.status} <> 'Selesai')::int`,
      })
      .from(essaySubmissionsTable);

    const [transactionStats] = await this.db
      .select({
        estimatedRevenue: sql<string>`coalesce(sum(${transactionsTable.amount}) filter (where ${transactionsTable.status} = 'Berhasil'), 0)::bigint`,
        pendingTransactions: sql<number>`count(*) filter (where ${transactionsTable.status} = 'Menunggu')::int`,
      })
      .from(transactionsTable);

    return {
      status: 'success',
      data: {
        totalUsers: userStats?.totalUsers ?? 0,
        totalStudents: userStats?.totalStudents ?? 0,
        totalTeachers: userStats?.totalTeachers ?? 0,
        totalAdmins: userStats?.totalAdmins ?? 0,
        activeMembers: userStats?.activeMembers ?? 0,
        totalPackages: packageStats?.totalPackages ?? 0,
        publishedPackages: packageStats?.publishedPackages ?? 0,
        unclassifiedPackages: packageStats?.unclassifiedPackages ?? 0,
        estimatedRevenue: Number(transactionStats?.estimatedRevenue ?? 0),
        pendingTransactions: transactionStats?.pendingTransactions ?? 0,
        pendingEssays: essayStats?.pendingEssays ?? 0,
      },
    };
  }
}
