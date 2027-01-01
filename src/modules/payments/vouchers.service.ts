import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import { vouchersTable } from '../../database/schema/vouchers.schema';
import { CreateVoucherDto } from './dto/create-voucher.dto';
import { UpdateVoucherDto } from './dto/update-voucher.dto';

const HABIS = 'Habis';
const NONAKTIF = 'Nonaktif';

/** Tanggal hari ini (`YYYY-MM-DD`, UTC) — pembanding `valid_until` yang juga string tanggal. */
function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface VoucherFilters {
  q?: string;
  status?: string;
  code?: string;
  tryoutId?: string;
}

@Injectable()
export class VouchersService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  private assertValidCalendarDate(dateStr: string): void {
    const parsedDate = new Date(`${dateStr}T00:00:00Z`);
    if (
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== dateStr
    ) {
      throw new BadRequestException('Tanggal masa berlaku tidak valid.');
    }
  }

  private normalizePackages(packages: string[]): string[] {
    const cleaned = Array.from(
      new Set(packages.map((item) => String(item).trim()).filter(Boolean)),
    );
    if (cleaned.length === 0) {
      throw new BadRequestException(
        'Pilih minimal satu paket atau pilih opsi Semua Paket.',
      );
    }
    if (cleaned.includes('all') && cleaned.length > 1) {
      throw new BadRequestException(
        'Opsi Semua Paket tidak boleh digabungkan dengan paket spesifik.',
      );
    }
    return cleaned;
  }

  async findAll(filters: VoucherFilters = {}) {
    const rows = await this.db
      .select()
      .from(vouchersTable)
      .orderBy(desc(vouchersTable.createdAt));

    const q = filters.q?.trim().toLowerCase();
    const status = filters.status?.trim();
    const code = filters.code?.trim().toLowerCase();
    const tryoutId = filters.tryoutId?.trim();

    return rows.filter((row) => {
      if (status && row.status !== status) return false;
      if (code && row.code.toLowerCase() !== code) return false;
      if (
        q &&
        !row.code.toLowerCase().includes(q) &&
        !row.title.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (
        tryoutId &&
        !row.applicablePackages.includes('all') &&
        !row.applicablePackages.includes(String(tryoutId))
      ) {
        return false;
      }
      return true;
    });
  }

  async findOne(id: string) {
    const [voucher] = await this.db
      .select()
      .from(vouchersTable)
      .where(eq(vouchersTable.id, id))
      .limit(1);

    if (!voucher) {
      throw new NotFoundException(`Voucher dengan ID ${id} tidak ditemukan.`);
    }

    return voucher;
  }

  async create(dto: CreateVoucherDto) {
    const normalizedCode = dto.code.trim().toUpperCase();
    const normalizedTitle = dto.title.trim();
    this.assertValidCalendarDate(dto.validUntil);
    const packages = this.normalizePackages(dto.applicablePackages);

    const [existing] = await this.db
      .select({ id: vouchersTable.id })
      .from(vouchersTable)
      .where(eq(vouchersTable.code, normalizedCode))
      .limit(1);

    if (existing) {
      throw new ConflictException('Kode voucher sudah digunakan.');
    }

    const [created] = await this.db
      .insert(vouchersTable)
      .values({
        code: normalizedCode,
        title: normalizedTitle,
        quota: dto.quota,
        usedCount: 0,
        validUntil: dto.validUntil,
        applicablePackages: packages,
        status: dto.status ?? 'Aktif',
      })
      .returning();

    return created;
  }

  async update(id: string, dto: UpdateVoucherDto) {
    const existing = await this.findOne(id);

    const nextCode =
      dto.code !== undefined ? dto.code.trim().toUpperCase() : existing.code;
    if (nextCode !== existing.code) {
      const [collision] = await this.db
        .select({ id: vouchersTable.id })
        .from(vouchersTable)
        .where(eq(vouchersTable.code, nextCode))
        .limit(1);
      if (collision) {
        throw new ConflictException('Kode voucher sudah digunakan.');
      }
    }

    if (dto.validUntil !== undefined) {
      this.assertValidCalendarDate(dto.validUntil);
    }

    const nextPackages =
      dto.applicablePackages !== undefined
        ? this.normalizePackages(dto.applicablePackages)
        : existing.applicablePackages;

    const nextQuota = dto.quota !== undefined ? dto.quota : existing.quota;
    if (nextQuota < existing.usedCount) {
      throw new BadRequestException(
        'Kuota tidak boleh lebih kecil dari jumlah penukaran saat ini.',
      );
    }

    let nextStatus = dto.status ?? existing.status;
    if (nextQuota <= existing.usedCount && dto.status !== 'Nonaktif') {
      nextStatus = 'Habis';
    } else if (
      nextQuota > existing.usedCount &&
      existing.status === 'Habis' &&
      !dto.status
    ) {
      nextStatus = 'Aktif';
    }

    const [updated] = await this.db
      .update(vouchersTable)
      .set({
        code: nextCode,
        title: dto.title !== undefined ? dto.title.trim() : existing.title,
        quota: nextQuota,
        validUntil: dto.validUntil ?? existing.validUntil,
        applicablePackages: nextPackages,
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(vouchersTable.id, id))
      .returning();

    return updated;
  }

  async remove(id: string) {
    await this.findOne(id);

    const [deleted] = await this.db
      .delete(vouchersTable)
      .where(eq(vouchersTable.id, id))
      .returning();

    return {
      message: 'Voucher berhasil dihapus',
      data: deleted,
    };
  }

  /**
   * Penukaran satu kode voucher oleh peserta (#40) — `POST /api/vouchers/redeem`.
   *
   * Kuota dipotong secara atomik: satu UPDATE bersyarat
   * `used_count = used_count + 1 WHERE code = ? AND used_count < quota`, jadi
   * dua penukaran bersamaan tidak pernah memakai melebihi `quota` — yang kalah
   * mendapat nol baris dan dijawab 409. Tidak ada baca-lalu-tulis untuk kuota.
   *
   * Urutan penolakan:
   * - kode tidak dikenal → 404;
   * - voucher `Nonaktif` → 409 (`tidak aktif`);
   * - `valid_until` lewat dari hari ini → 409 (`kedaluwarsa`);
   * - status `Habis` atau `used_count >= quota` → 409 (`kuota habis`);
   * - kalah balapan dengan penukaran lain → UPDATE nol baris → 409
   *   (`kuota habis`, sama seperti voucher yang kuotanya baru saja ludes).
   *
   * Voucher yang penukarannya menghabiskan kuota ditandai `Habis` pada UPDATE
   * yang sama, jadi daftar admin langsung menampilkan statusnya.
   */
  async redeem(code: string) {
    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) {
      throw new BadRequestException('Masukkan kode voucher terlebih dahulu.');
    }

    const [voucher] = await this.db
      .select()
      .from(vouchersTable)
      .where(eq(vouchersTable.code, normalizedCode))
      .limit(1);
    if (!voucher) {
      throw new NotFoundException(
        `Kode voucher "${normalizedCode}" tidak ditemukan.`,
      );
    }

    if (voucher.status === NONAKTIF) {
      throw new ConflictException(
        `Voucher "${normalizedCode}" saat ini tidak aktif.`,
      );
    }

    // Perbandingan string `YYYY-MM-DD` dengan hari ini (UTC): voucher yang
    // berakhir HARI INI masih sah sepanjang hari itu, baru ditolak besok.
    if (voucher.validUntil < todayIsoDate()) {
      throw new ConflictException(
        `Masa berlaku voucher "${normalizedCode}" telah kedaluwarsa (${voucher.validUntil}).`,
      );
    }

    if (voucher.status === HABIS || voucher.usedCount >= voucher.quota) {
      throw new ConflictException(
        `Kuota voucher "${normalizedCode}" sudah habis.`,
      );
    }

    // Pemotongan kuota: satu UPDATE bersyarat, tanpa baca-lalu-tulis kembali.
    // `used_count < quota` di WHERE adalah penjaganya — bila penukaran lain
    // lebih dulu menghabiskan kuota, UPDATE ini tidak mengenai baris apa pun.
    // `status = 'Aktif'` di WHERE juga penjaga `case when ... else status`:
    // voucher `Nonaktif` tidak pernah sampai ke UPDATE ini (sudah ditolak di
    // atas), jadi cabang `else` hanya menghidupkan status `Aktif`.
    const [updated] = await this.db
      .update(vouchersTable)
      .set({
        usedCount: sql`${vouchersTable.usedCount} + 1`,
        status: sql`case when ${vouchersTable.usedCount} + 1 >= ${vouchersTable.quota} then ${HABIS} else ${vouchersTable.status} end`,
        updatedAt: new Date(),
      })
      .where(
        sql`${vouchersTable.id} = ${voucher.id} and ${vouchersTable.status} = 'Aktif' and ${vouchersTable.usedCount} < ${vouchersTable.quota}`,
      )
      .returning();

    if (!updated) {
      throw new ConflictException(
        `Kuota voucher "${normalizedCode}" sudah habis.`,
      );
    }

    return {
      message: `Voucher "${updated.code}" berhasil ditukarkan.`,
      data: updated,
    };
  }
}
