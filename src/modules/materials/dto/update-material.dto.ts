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
 * Perubahan sebagian satu materi (#44) — body
 * `PATCH /api/classes/:id/materials/:materialId`.
 *
 * Semua field opsional, dan pasangan jenis ↔ isi/tautan diperiksa terhadap
 * nilai **efektif** (nilai DTO bila dikirim, nilai baris tersimpan bila tidak)
 * di `MaterialsService.update` — pola yang sama dengan `UpdateClassDto`
 * (ADR-0002). Karena itu DTO ini tidak menyalin aturan
 * `content`/`url`-wajib dari `CreateMaterialDto`: mengirim `title` saja tidak
 * boleh memaksa klien mengirim ulang `content`/`url`.
 *
 * `position` diterima di sini karena penataan urutan materi adalah bagian
 * dari "edit materi" — tidak ada endpoint reorder terpisah.
 */
export class UpdateMaterialDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Judul materi wajib berupa teks.' })
  @Length(3, 255, { message: MATERIAL_TITLE_MESSAGE })
  title?: string;

  @IsOptional()
  @IsIn(MATERIAL_TYPES, { message: MATERIAL_TYPE_MESSAGE })
  type?: MaterialType;

  @IsOptional()
  @IsString({ message: 'Isi materi wajib berupa teks.' })
  content?: string | null;

  @IsOptional()
  @IsString({ message: 'Tautan materi wajib berupa teks.' })
  url?: string | null;

  @IsOptional()
  @IsInt({ message: MATERIAL_POSITION_MESSAGE })
  @Min(0, { message: MATERIAL_POSITION_MESSAGE })
  @Max(MAX_POSITION, { message: MATERIAL_POSITION_MESSAGE })
  position?: number;
}
