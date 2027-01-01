import {
  BadRequestException,
  InternalServerErrorException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import type { AuthenticatedUser, UserRole } from '../../common/auth';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import {
  classMaterialsTable,
  classesTable,
  type Class,
  type ClassMaterial,
  type MaterialType,
} from '../../database/schema';
import { CreateMaterialDto } from './dto/create-material.dto';
import { UpdateMaterialDto } from './dto/update-material.dto';
import {
  MATERIAL_POSITION_MESSAGE,
  MATERIAL_TITLE_MESSAGE,
  MAX_POSITION,
  MATERIAL_TYPE_MESSAGE,
  isMaterialType,
  resolveMaterialContent,
} from './material-rules';

/**
 * Pemanggil yang meminta tindakan pada materi: identitas sesi (`id` dan
 * `role`). `id` dipakai untuk memeriksa kepemilikan kelas (`classes.teacher_id`)
 * dan sebagai `created_by`.
 */
export type MaterialActor = Pick<AuthenticatedUser, 'id' | 'role'>;

/**
 * Bentuk satu materi untuk klien (#44). Mengikuti record mock frontend
 * `{ id, classId, title, type, content, url }` ditambah urutan, pencatat, dan
 * cap waktu. `content`/`url` saling melengkapi menurut `type`:
 * `text` → `url` selalu `null`; `document`/`video` → `content` boleh `null`.
 */
export type MaterialView = {
  id: string;
  classId: string;
  title: string;
  type: MaterialType;
  content: string | null;
  url: string | null;
  position: number;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Menyusun baris `class_materials` menjadi bentuk respons. Semua endpoint
 * materi memakai fungsi ini supaya kuncinya satu bentuk: `findAll`, `create`,
 * `update`, dan `remove`.
 * @param row Baris `class_materials`.
 */
function toView(row: ClassMaterial): MaterialView {
  return {
    id: row.id,
    classId: row.classId,
    title: row.title,
    type: row.type,
    content: row.content,
    url: row.url,
    position: row.position,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Peran yang boleh menulis materi kelas mana pun (superuser tulis repo ini). */
const ADMIN: UserRole = 'admin';

/**
 * Layanan materi kelas (#44) — sub-rute `/api/classes/:id/materials`.
 *
 * Satu materi milik satu kelas: judul, jenis (`text`/`document`/`video`), isi
 * teks dan/atau tautan http/https, dan `position` untuk urutan tampil. Hanya
 * tautan — tidak ada unggahan berkas (spesifikasi induk #29).
 *
 * Aturan akses (diputuskan di sini, lihat README modul):
 * - **Baca** (`findAll`): sesi mana pun — sama dengan `GET /api/classes/:id`
 *   (#42). Layar kelas peserta (#44), kelas pengajar (#47), dan admin semua
 *   membutuhkan daftarnya; pembatasan per peserta belum ada karena "kelas yang
 *   saya ikuti" (#44) belum menyediakan endpoint daftar kelas peserta.
 * - **Tulis** (`create`/`update`/`remove`): pengajar **pemilik kelas**
 *   (`classes.teacher_id` = sesi) atau admin. Pengajar kelas lain → 403;
 *   peserta → 403 (sudah ditolak `@Roles('teacher', 'admin')` di controller).
 */
@Injectable()
export class MaterialsService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  /** Status kesiapan modul, sama seperti modul lain. */
  getModuleInfo() {
    return {
      module: 'materials',
      databaseConnected: Boolean(this.db),
    };
  }

  /**
   * Membaca kelas untuk sub-rute materi, atau 404 bila tidak ada.
   * @param classId Id kelas (uuid).
   * @returns Baris `classes` (dipakai untuk memeriksa `teacherId`).
   */
  private async requireClass(classId: string): Promise<Class> {
    const [kelas] = await this.db
      .select()
      .from(classesTable)
      .where(eq(classesTable.id, classId))
      .limit(1);

    if (!kelas) {
      throw new NotFoundException(
        `Kelas dengan ID ${classId} tidak ditemukan.`,
      );
    }
    return kelas;
  }

  /**
   * Memastikan pemanggil boleh menulis materi kelas ini: pengajar pemilik
   * kelas atau admin. Kelas yang tidak ada → 404 lebih dulu, supaya pengajar
   * tahu kelasnya sendiri yang salah sebelum aturan kepemilikan bicara.
   *
   * @param classId Id kelas (uuid).
   * @param actor Identitas sesi (`id`, `role`).
   * @returns Kelas yang sudah diperiksa.
   * @throws NotFoundException 404 bila kelas tidak ada.
   * @throws ForbiddenException 403 bila pengajar bukan pemilik kelas.
   */
  private async requireWriteAccess(
    classId: string,
    actor: MaterialActor,
  ): Promise<Class> {
    const kelas = await this.requireClass(classId);

    if (actor.role !== ADMIN && kelas.teacherId !== actor.id) {
      throw new ForbiddenException(
        'Anda bukan pengajar kelas ini; materi kelas lain tidak dapat diubah.',
      );
    }
    return kelas;
  }

  /**
   * Membaca satu materi milik satu kelas, atau 404 bila tidak ada / milik
   * kelas lain. Materi yang ada tetapi bukan milik kelas di URL dijawab 404
   * (bukan 400): bagi sub-rute kelas ini, materi itu memang tidak ada.
   *
   * @param classId Id kelas (uuid).
   * @param materialId Id materi (uuid).
   * @returns Baris `class_materials`.
   */
  private async requireMaterial(
    classId: string,
    materialId: string,
  ): Promise<ClassMaterial> {
    const [materi] = await this.db
      .select()
      .from(classMaterialsTable)
      .where(
        and(
          eq(classMaterialsTable.id, materialId),
          eq(classMaterialsTable.classId, classId),
        ),
      )
      .limit(1);

    if (!materi) {
      throw new NotFoundException(
        `Materi dengan ID ${materialId} tidak ditemukan.`,
      );
    }
    return materi;
  }

  /**
   * Daftar materi satu kelas, terurut `position` lalu `createdAt` (dan `id`
   * sebagai pemutus terakhir — dua materi ber-`position` sama tidak boleh
   * bertukar tempat antar-panggilan).
   *
   * Kelas yang tidak ada → 404. Aturan baca: sesi mana pun (lihat doc kelas).
   *
   * @param classId Id kelas (uuid).
   * @returns Daftar materi kelas, terurut.
   */
  async findAll(classId: string): Promise<MaterialView[]> {
    await this.requireClass(classId);

    const rows = await this.db
      .select()
      .from(classMaterialsTable)
      .where(eq(classMaterialsTable.classId, classId))
      .orderBy(
        asc(classMaterialsTable.position),
        asc(classMaterialsTable.createdAt),
        asc(classMaterialsTable.id),
      );

    return rows.map(toView);
  }

  /**
   * Mempublikasikan satu materi baru ke kelas (#44).
   *
   * - `position` tidak diisi klien: diturunkan sebagai `max(position) + 1`
   *   (kelas kosong → `0`), jadi materi baru selalu tampil paling akhir tanpa
   *   menggeser yang lain. Klien boleh mengirim `position` eksplisit (mis.
   *   `0` untuk menyisipkan di atas).
   * - `type` + `content`/`url` diperiksa ulang di sini (`resolveMaterialContent`)
   *   walau DTO sudah memeriksanya, karena layanan bisa dipanggil tanpa HTTP.
   * - `createdBy` = id sesi yang membuat.
   *
   * @param classId Id kelas (uuid).
   * @param dto Judul, jenis, isi/tautan, `position` opsional.
   * @param actor Identitas sesi (pengajar pemilik atau admin).
   * @returns Materi yang baru dibuat.
   */
  async create(
    classId: string,
    dto: CreateMaterialDto,
    actor: MaterialActor,
  ): Promise<MaterialView> {
    await this.requireWriteAccess(classId, actor);

    if (!isMaterialType(dto.type)) {
      throw new BadRequestException(MATERIAL_TYPE_MESSAGE);
    }
    const payload = resolveMaterialContent(dto.type, dto.content, dto.url);
    const position = this.resolvePosition(dto.position);
    const title = this.resolveTitle(dto.title);

    const finalPosition = position ?? (await this.nextPosition(classId));

    const [created] = await this.db
      .insert(classMaterialsTable)
      .values({
        classId,
        title,
        type: payload.type,
        content: payload.content,
        url: payload.url,
        position: finalPosition,
        createdBy: actor.id,
      })
      .returning();

    if (!created) {
      // Kelas sudah diperiksa `requireWriteAccess`; INSERT tanpa baris hanya
      // mungkin karena kegagalan basis data (mis. kelas terhapus bersamaan).
      throw new InternalServerErrorException('Gagal menyimpan materi.');
    }
    return toView(created);
  }

  /**
   * Mengubah sebagian satu materi — judul, jenis, isi, tautan, dan/atau
   * urutan.
   *
   * Pasangan jenis ↔ isi diperiksa terhadap nilai **efektif** (nilai DTO bila
   * dikirim, nilai baris tersimpan bila tidak), sama seperti `PATCH /api/classes/:id`
   * untuk pasangan jenjang-kelas (ADR-0002): `PATCH { "type": "text" }` pada
   * materi `video` tanpa `content` ditolak 400, walaupun `content` tidak ikut
   * dikirim. Mengganti jenis dari `text` ke `video` tanpa `url` juga 400.
   *
   * @param classId Id kelas (uuid).
   * @param materialId Id materi (uuid).
   * @param dto Perubahan sebagian.
   * @param actor Identitas sesi (pengajar pemilik atau admin).
   * @returns Materi setelah perubahan.
   */
  async update(
    classId: string,
    materialId: string,
    dto: UpdateMaterialDto,
    actor: MaterialActor,
  ): Promise<MaterialView> {
    await this.requireWriteAccess(classId, actor);
    const existing = await this.requireMaterial(classId, materialId);

    if (dto.type !== undefined && !isMaterialType(dto.type)) {
      throw new BadRequestException(MATERIAL_TYPE_MESSAGE);
    }

    const type = dto.type ?? existing.type;
    const content = dto.content !== undefined ? dto.content : existing.content;
    const url = dto.url !== undefined ? dto.url : existing.url;
    const payload = resolveMaterialContent(type, content, url);

    const title =
      dto.title !== undefined ? this.resolveTitle(dto.title) : existing.title;
    const position =
      dto.position !== undefined
        ? this.requirePosition(dto.position)
        : existing.position;

    const [updated] = await this.db
      .update(classMaterialsTable)
      .set({
        title,
        type: payload.type,
        content: payload.content,
        url: payload.url,
        position,
        updatedAt: new Date(),
      })
      // Disaring juga oleh `classId` meski `requireMaterial` sudah memeriksa
      // pasangannya — tulis tidak boleh bergantung pada satu pembacaan awal.
      .where(
        and(
          eq(classMaterialsTable.id, materialId),
          eq(classMaterialsTable.classId, classId),
        ),
      )
      .returning();

    if (!updated) {
      throw new NotFoundException(
        `Materi dengan ID ${materialId} tidak ditemukan.`,
      );
    }
    return toView(updated);
  }

  /**
   * Menghapus satu materi. Bentuk respons mengikuti `classes`/`tryouts`:
   * `{ message, data }` dengan materi yang dihapus.
   *
   * @param classId Id kelas (uuid).
   * @param materialId Id materi (uuid).
   * @param actor Identitas sesi (pengajar pemilik atau admin).
   */
  async remove(classId: string, materialId: string, actor: MaterialActor) {
    await this.requireWriteAccess(classId, actor);
    const existing = await this.requireMaterial(classId, materialId);

    await this.db
      .delete(classMaterialsTable)
      .where(
        and(
          eq(classMaterialsTable.id, materialId),
          eq(classMaterialsTable.classId, classId),
        ),
      );

    return {
      message: 'Materi berhasil dihapus',
      data: toView(existing),
    };
  }

  /**
   * Memeriksa dan menormalkan judul materi (di-trim, 3–255 karakter).
   * @param title Judul mentah.
   * @returns Judul yang sudah di-trim.
   * @throws BadRequestException 400 bila terlalu pendek/panjang atau bukan teks.
   */
  private resolveTitle(title: unknown): string {
    const teks = typeof title === 'string' ? title.trim() : '';
    if (teks.length < 3 || teks.length > 255) {
      throw new BadRequestException(MATERIAL_TITLE_MESSAGE);
    }
    return teks;
  }

  /**
   * Menormalkan `position` buatan klien: bilangan bulat ≥ 0.
   * @param position Nilai mentah `position` (atau `undefined` bila tidak dikirim).
   * @returns Bilangan bulat ≥ 0, atau `undefined` bila tidak dikirim.
   * @throws BadRequestException 400 bila bukan bilangan bulat ≥ 0.
   */
  private resolvePosition(position: unknown): number | undefined {
    if (position === undefined) return undefined;
    return this.requirePosition(position);
  }

  /**
   * Memeriksa `position` wajib: bilangan bulat ≥ 0.
   * @param position Nilai mentah `position`.
   * @returns Bilangan bulat ≥ 0.
   * @throws BadRequestException 400 bila bukan bilangan bulat ≥ 0.
   */
  private requirePosition(position: unknown): number {
    if (
      typeof position !== 'number' ||
      !Number.isInteger(position) ||
      position < 0 ||
      position > MAX_POSITION
    ) {
      throw new BadRequestException(MATERIAL_POSITION_MESSAGE);
    }
    return position;
  }

  /**
   * Menurunkan `position` berikutnya untuk kelas ini: `max(position) + 1`,
   * atau `0` bila kelas belum punya materi.
   *
   * Memakai satu SELECT semua `position` kelas (biasanya pendek) lalu dihitung
   * di sini — bukan `MAX` SQL — supaya hasilnya sama persis dengan yang
   * dihitung di basis data dan tetap bisa diuji tanpa Postgres.
   *
   * @param classId Id kelas (uuid).
   * @returns `position` berikutnya (≥ 0).
   */
  private async nextPosition(classId: string): Promise<number> {
    const rows = await this.db
      .select({ position: classMaterialsTable.position })
      .from(classMaterialsTable)
      .where(eq(classMaterialsTable.classId, classId));

    const positions = rows.map((row) => row.position);
    return positions.length === 0 ? 0 : Math.max(...positions) + 1;
  }
}
