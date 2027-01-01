import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';
import type { MaterialType } from '../../../database/schema';
import {
  MATERIAL_POSITION_MESSAGE,
  MATERIAL_TITLE_MESSAGE,
  MAX_POSITION,
  MATERIAL_TYPE_MESSAGE,
  MATERIAL_TYPES,
} from '../material-rules';

/**
 * Mempublikasikan satu materi ke kelas (#44) — body
 * `POST /api/classes/:id/materials`.
 *
 * Bentuknya mengikuti aksi frontend `saveMaterial({ classId, title, type,
 * content, url })`: `classId` sudah ada di URL, `title` dan `type` wajib,
 * `content` untuk materi teks, `url` untuk tautan dokumen/video.
 *
 * DTO memeriksa bentuknya saja (judul 3–255 setelah trim, `type` salah satu
 * kosakata baku, `position` bilangan bulat ≥ 0). Pasangan jenis ↔ isi
 * (`text` wajib `content`; `document`/`video` wajib `url` http/https)
 * diperiksa `resolveMaterialContent` di layanan — satu tempat aturan itu, juga
 * berlaku untuk PATCH yang mencari nilai efektif dan untuk pemanggilan
 * layanan tanpa HTTP.
 */
export class CreateMaterialDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Judul materi wajib berupa teks.' })
  @Length(3, 255, { message: MATERIAL_TITLE_MESSAGE })
  title!: string;

  @IsIn(MATERIAL_TYPES, { message: MATERIAL_TYPE_MESSAGE })
  type!: MaterialType;

  // Isi teks — wajib untuk `text`, opsional (pengantar) untuk
  // `document`/`video`. Tidak di-`@IsString` tegas di sini: nilai yang bukan
  // teks ditolak aturan jenis di layanan dengan pesan yang sama.
  @IsOptional()
  @IsString({ message: 'Isi materi wajib berupa teks.' })
  content?: string | null;

  // Tautan luar — wajib untuk `document`/`video` dan harus http/https;
  // divalidasi `normalizeMaterialUrl` (menolak `javascript:` dan skema lain).
  @IsOptional()
  @IsString({ message: 'Tautan materi wajib berupa teks.' })
  url?: string | null;

  // Urutan tampil; bila tidak dikirim layanan memakai `max(position) + 1`.
  @IsOptional()
  @IsInt({ message: MATERIAL_POSITION_MESSAGE })
  @Min(0, { message: MATERIAL_POSITION_MESSAGE })
  @Max(MAX_POSITION, { message: MATERIAL_POSITION_MESSAGE })
  position?: number;
}
