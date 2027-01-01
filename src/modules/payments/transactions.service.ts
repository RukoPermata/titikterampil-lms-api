import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import {
  transactionsTable,
  tryoutsTable,
  usersTable,
  type Transaction,
  type TransactionStatus,
} from '../../database/schema';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import {
  ALLOWED_TRANSACTION_STATUSES,
  type TransactionFilters,
} from './dto/query-transactions.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { CONFIRMED_TRANSACTION_STATUS } from './entitlement';

/** Status awal transaksi baru: paket berbayar terkunci sampai dikonfirmasi. */
const PENDING: TransactionStatus = 'Menunggu';

/** `req.user` minimal yang dibutuhkan layanan: admin, atau peserta pemilik. */
export type TransactionActor = { id: string; role: string };

/**
 * Bentuk baris transaksi untuk klien, sama dengan record mock frontend
 * (`studentName`, `packageTitle`, `amount`, `paymentMethod`, `status`,
 * `date`) supaya layar transaksi admin dan checkout bisa memakainya tanpa
 * penerjemah (#39). `studentName` dan `packageTitle` datang dari JOIN, bukan
 * disalin ke baris; `date` = waktu pembuatan transaksi (ISO 8601).
 * `provider`/`externalId` ikut dikirim meski kosong sekarang: gateway nanti
 * mengisinya tanpa mengubah bentuk respons.
 */
function toView(row: {
  transaction: Transaction;
  studentName: string | null;
  packageTitle: string | null;
}) {
  const { transaction } = row;
  return {
    id: transaction.id,
    studentId: transaction.studentId,
    studentName: row.studentName,
    tryoutId: transaction.tryoutId,
    packageTitle: row.packageTitle,
    amount: transaction.amount,
    paymentMethod: transaction.paymentMethod,
    status: transaction.status,
    date: transaction.createdAt.toISOString(),
    createdAt: transaction.createdAt,
    updatedAt: transaction.updatedAt,
    confirmedAt: transaction.confirmedAt,
    confirmedBy: transaction.confirmedBy,
    provider: transaction.provider,
    externalId: transaction.externalId,
    note: transaction.note,
  };
}

export type TransactionView = ReturnType<typeof toView>;

/**
 * Layanan transaksi pembayaran paket berbayar (PIC: Fityah Bayoediansyah
 * Harahap). Tahap 5 (#39): daftar & detail transaksi, peserta membuat
 * transaksi untuk paket berbayar, admin mengonfirmasi pembayaran secara
 * manual, dan gerbang hak akses paket berbayar (`entitlement.ts` dipanggil
 * penyedia paket CBT). Belum ada gateway: `provider`/`externalId` sengaja
 * kosong dan gateway kelak mengisinya tanpa mengubah bentuk tabel.
 */
@Injectable()
export class TransactionsService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  /** Query dasar: transaksi + nama peserta + judul paket. */
  private baseQuery() {
    return this.db
      .select({
        transaction: transactionsTable,
        studentName: usersTable.fullname,
        packageTitle: tryoutsTable.title,
      })
      .from(transactionsTable)
      .innerJoin(usersTable, eq(transactionsTable.studentId, usersTable.id))
      .innerJoin(tryoutsTable, eq(transactionsTable.tryoutId, tryoutsTable.id));
  }

  /**
   * Daftar transaksi untuk admin. Filter mengikuti `transactionsQuery`
   * frontend: `q` (nama peserta, judul paket, metode bayar, catatan),
   * `status`, `studentId`, `tryoutId`.
   */
  async findAll(filters: TransactionFilters = {}): Promise<TransactionView[]> {
    const conditions: SQL[] = [];

    const status = filters.status?.trim();
    if (status) {
      if (!(ALLOWED_TRANSACTION_STATUSES as readonly string[]).includes(status))
        throw new BadRequestException(
          'Status harus salah satu dari "Menunggu", "Berhasil", "Gagal", atau "Kedaluwarsa".',
        );
      conditions.push(
        eq(transactionsTable.status, status as TransactionStatus),
      );
    }

    const studentId = filters.studentId?.trim();
    if (studentId) conditions.push(eq(transactionsTable.studentId, studentId));

    const tryoutId = filters.tryoutId?.trim();
    if (tryoutId) {
      const id = Number(tryoutId);
      if (!Number.isInteger(id) || id <= 0)
        throw new BadRequestException('ID paket tidak valid.');
      conditions.push(eq(transactionsTable.tryoutId, id));
    }

    const q = filters.q?.trim();
    if (q) {
      const search = or(
        ilike(usersTable.fullname, `%${q}%`),
        ilike(tryoutsTable.title, `%${q}%`),
        ilike(transactionsTable.paymentMethod, `%${q}%`),
        ilike(transactionsTable.note, `%${q}%`),
      );
      if (search) conditions.push(search);
    }

    const base = this.baseQuery();
    const rows =
      conditions.length > 0
        ? await base
            .where(and(...conditions))
            .orderBy(desc(transactionsTable.createdAt))
        : await base.orderBy(desc(transactionsTable.createdAt));

    return rows.map(toView);
  }

  /** Mengambil satu transaksi berdasarkan ID, atau 404 bila tidak ada. */
  async findOne(id: string): Promise<TransactionView> {
    const [row] = await this.baseQuery()
      .where(eq(transactionsTable.id, id))
      .limit(1);
    if (!row)
      throw new NotFoundException(`Transaksi dengan ID ${id} tidak ditemukan.`);
    return toView(row);
  }

  /** Transaksi milik seorang peserta, urut terbaru lebih dulu. */
  async findMine(studentId: string): Promise<TransactionView[]> {
    const rows = await this.baseQuery()
      .where(eq(transactionsTable.studentId, studentId))
      .orderBy(desc(transactionsTable.createdAt));
    return rows.map(toView);
  }

  /**
   * Mencatat transaksi pembelian satu paket berbayar oleh peserta (#39).
   *
   * - Peserta (`role: 'student'`) selalu membeli untuk dirinya sendiri;
   *   `studentId` lain di body ditolak 403. Admin boleh menyebut `studentId`
   *   untuk mencatat pembelian atas nama peserta.
   * - Paket harus ada dan `published`; draf dan arsip dijawab tidak ditemukan.
   * - Paket gratis tidak memerlukan transaksi (gerbang CBT membukanya
   *   langsung), jadi ditolak 400; paket berbayar tanpa harga juga 400.
   * - Nominal diambil dari `tryouts.price` di server, bukan dari body.
   * - Sudah punya transaksi `Berhasil` untuk paket itu → 409. Sudah punya
   *   transaksi `Menunggu` → transaksi yang sama dikembalikan, supaya
   *   checkout yang diulang tidak menumpuk pending. Transaksi
   *   `Gagal`/`Kedaluwarsa` boleh diganti transaksi baru.
   * - Transaksi baru berstatus `Menunggu`; paket tetap terkunci sampai
   *   `confirm` mengubahnya menjadi `Berhasil`.
   */
  async create(
    dto: CreateTransactionDto,
    actor: TransactionActor,
  ): Promise<TransactionView> {
    const isAdmin = actor.role === 'admin';
    if (!isAdmin && actor.role !== 'student')
      throw new ForbiddenException(
        'Hanya peserta atau admin yang dapat membuat transaksi.',
      );
    if (!isAdmin && dto.studentId && dto.studentId !== actor.id)
      throw new ForbiddenException(
        'Peserta hanya dapat membuat transaksi untuk dirinya sendiri.',
      );
    const studentId = dto.studentId ?? actor.id;

    const [student] = await this.db
      .select({ role: usersTable.role })
      .from(usersTable)
      .where(eq(usersTable.id, studentId))
      .limit(1);
    if (!student) throw new NotFoundException('Peserta tidak ditemukan.');
    if (student.role !== 'student')
      throw new BadRequestException('Transaksi hanya untuk akun peserta.');

    const [tryout] = await this.db
      .select({
        id: tryoutsTable.id,
        price: tryoutsTable.price,
        isFree: tryoutsTable.isFree,
        status: tryoutsTable.status,
      })
      .from(tryoutsTable)
      .where(eq(tryoutsTable.id, dto.tryoutId))
      .limit(1);
    // Sama seperti penyedia paket CBT: draf/arsip dijawab sama dengan paket
    // yang tidak ada.
    if (!tryout || tryout.status !== 'published')
      throw new NotFoundException('Paket ujian tidak ditemukan.');
    if (tryout.isFree && tryout.price <= 0)
      throw new BadRequestException('Paket gratis tidak memerlukan transaksi.');
    if (tryout.price <= 0)
      throw new BadRequestException(
        'Paket berbayar belum memiliki harga. Hubungi admin.',
      );

    // Cek "sudah punya transaksi" lalu INSERT harus satu kesatuan: dua
    // checkout bersamaan untuk peserta+paket yang sama tidak boleh menumpuk
    // baris `Menunggu`. Kunci advisory per (peserta, paket) dipegang sampai
    // transaksi selesai; pola yang sama dengan `CbtService.start`.
    const transactionId = await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${studentId}), ${tryout.id}::integer)`,
      );
      const [existing] = await tx
        .select()
        .from(transactionsTable)
        .where(
          and(
            eq(transactionsTable.studentId, studentId),
            eq(transactionsTable.tryoutId, tryout.id),
          ),
        )
        .orderBy(desc(transactionsTable.createdAt))
        .limit(1);
      if (existing?.status === CONFIRMED_TRANSACTION_STATUS)
        throw new ConflictException('Paket ini sudah dimiliki peserta.');
      if (existing?.status === PENDING) return existing.id;

      const [created] = await tx
        .insert(transactionsTable)
        .values({
          studentId,
          tryoutId: tryout.id,
          amount: tryout.price,
          paymentMethod: dto.paymentMethod?.trim() || null,
          status: PENDING,
        })
        .returning({ id: transactionsTable.id });
      return created.id;
    });

    return this.findOne(transactionId);
  }

  /**
   * Menulis satu perubahan status + jejak konfirmasi dalam satu UPDATE.
   *
   * Syarat status ikut di WHERE (`expected` = status yang dibaca pemanggil):
   * bila baris berubah di antara baca dan tulis — mis. admin lain baru saja
   * mengonfirmasi — UPDATE tidak menyentuh apa pun dan jawabannya 409, bukan
   * menimpa `Berhasil` menjadi `Gagal` (paket berbayar tidak boleh dicabut
   * diam-diam).
   */
  private async apply(
    id: string,
    expected: TransactionStatus,
    change: {
      status: TransactionStatus;
      note: string | null;
      confirmedAt: Date | null;
      confirmedBy: string | null;
    },
  ) {
    const updated = await this.db
      .update(transactionsTable)
      .set({ ...change, updatedAt: new Date() })
      .where(
        and(
          eq(transactionsTable.id, id),
          eq(transactionsTable.status, expected),
        ),
      )
      .returning({ id: transactionsTable.id });
    if (updated.length === 0)
      throw new ConflictException(
        'Transaksi berubah oleh proses lain. Muat ulang lalu coba lagi.',
      );
    return this.findOne(id);
  }

  /**
   * Konfirmasi manual oleh admin — endpoint `POST /transactions/:id/confirm`.
   * Transaksi `Menunggu` menjadi `Berhasil` dengan `confirmedAt` = sekarang
   * dan `confirmedBy` = admin yang mengonfirmasi; itulah satu-satunya status
   * yang membuka paket berbayar di gerbang CBT (#39). Belum ada gateway,
   * jadi konfirmasi admin adalah jalur pembayarannya; gateway kelak cukup
   * mengubah transaksi ke `Berhasil` yang sama.
   *
   * Idempoten: transaksi yang sudah `Berhasil` dikembalikan apa adanya tanpa
   * menimpa `confirmedAt`/`confirmedBy` (klik ganda dan retry tidak mengubah
   * jejak konfirmasi). Transaksi `Gagal`/`Kedaluwarsa` tidak dapat
   * dikonfirmasi (409) — peserta membuat transaksi baru.
   */
  async confirm(id: string, actor: TransactionActor): Promise<TransactionView> {
    const [existing] = await this.db
      .select()
      .from(transactionsTable)
      .where(eq(transactionsTable.id, id))
      .limit(1);
    if (!existing)
      throw new NotFoundException(`Transaksi dengan ID ${id} tidak ditemukan.`);
    if (existing.status === CONFIRMED_TRANSACTION_STATUS)
      return this.findOne(id);
    if (existing.status !== PENDING)
      throw new ConflictException(
        `Transaksi berstatus ${existing.status} tidak dapat dikonfirmasi.`,
      );

    const now = new Date();
    await this.db
      .update(transactionsTable)
      .set({
        status: CONFIRMED_TRANSACTION_STATUS,
        confirmedAt: now,
        confirmedBy: actor.id,
        updatedAt: now,
      })
      // Syarat status ikut di WHERE: bila admin lain lebih dulu mengonfirmasi
      // (balapan), UPDATE tidak mengubah baris dan respons tetap baris yang
      // sudah `Berhasil` oleh yang menang.
      .where(
        and(
          eq(transactionsTable.id, id),
          eq(transactionsTable.status, PENDING),
        ),
      )
      .returning();

    return this.findOne(id);
  }

  /**
   * Perubahan transaksi oleh admin lewat `PATCH /transactions/:id`.
   * Menetapkan `Berhasil` sama dengan `confirm` (mengisi `confirmedAt` dan
   * `confirmedBy`). Transaksi yang sudah `Berhasil` tidak diturunkan lagi ke
   * status lain: mencabut paket yang sudah dibayar bukan operasi yang
   * didukung (409).
   */
  async update(
    id: string,
    dto: UpdateTransactionDto,
    actor: TransactionActor,
  ): Promise<TransactionView> {
    const [existing] = await this.db
      .select()
      .from(transactionsTable)
      .where(eq(transactionsTable.id, id))
      .limit(1);
    if (!existing)
      throw new NotFoundException(`Transaksi dengan ID ${id} tidak ditemukan.`);

    const status = dto.status ?? existing.status;
    const note =
      dto.note !== undefined ? dto.note.trim() || null : existing.note;

    if (status === CONFIRMED_TRANSACTION_STATUS) {
      if (existing.status !== CONFIRMED_TRANSACTION_STATUS) {
        await this.confirm(id, actor);
      }
      const confirmed = await this.findOne(id);
      if (note === confirmed.note) return confirmed;
      // Catatan saja yang berubah; status dan jejak konfirmasi sudah final.
      return this.apply(id, CONFIRMED_TRANSACTION_STATUS, {
        status: CONFIRMED_TRANSACTION_STATUS,
        note,
        confirmedAt: confirmed.confirmedAt,
        confirmedBy: confirmed.confirmedBy,
      });
    }

    if (existing.status === CONFIRMED_TRANSACTION_STATUS)
      throw new ConflictException(
        'Transaksi yang sudah dikonfirmasi tidak dapat diubah statusnya.',
      );
    if (status === existing.status && note === existing.note)
      return this.findOne(id);

    return this.apply(id, existing.status, {
      status,
      note,
      confirmedAt: existing.confirmedAt,
      confirmedBy: existing.confirmedBy,
    });
  }
}
