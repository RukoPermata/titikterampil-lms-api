import { Transform } from 'class-transformer';
import { IsOptional, IsString, Length } from 'class-validator';
import {
  ASSIGNMENT_DUE_AT_MESSAGE,
  ASSIGNMENT_INSTRUCTIONS_MESSAGE,
  ASSIGNMENT_TITLE_MESSAGE,
} from '../assignment-rules';
import { IsIsoDueAt } from './is-iso-due-at';

/**
 * Membuat satu tugas kelas (#45) — body `POST /api/classes/:id/assignments`.
 *
 * Bentuknya mengikuti aksi frontend `saveAssignment({ classId, title,
 * instructions, dueAt })`: `classId` sudah ada di URL, `title` dan
 * `instructions` wajib, `dueAt` tenggat ISO 8601 **opsional** (tugas tanpa
 * tenggat sah — lihat README modul).
 *
 * DTO memeriksa bentuknya saja (judul 3–255 setelah trim, petunjuk tidak
 * kosong, tenggat berupa tanggal-waktu ISO 8601 dengan zona waktu). Layanan
 * memeriksa hal yang sama lewat `assignment-rules.ts` untuk pemanggilan tanpa
 * HTTP.
 */
export class CreateAssignmentDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Judul tugas wajib berupa teks.' })
  @Length(3, 255, { message: ASSIGNMENT_TITLE_MESSAGE })
  title!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: ASSIGNMENT_INSTRUCTIONS_MESSAGE })
  @Length(1, 5000, { message: ASSIGNMENT_INSTRUCTIONS_MESSAGE })
  instructions!: string;

  // Tenggat: tanggal-waktu ISO 8601 dengan zona waktu (`Z` atau `±HH:mm`).
  // Diperiksa sebagai teks lalu diurai di layanan (`parseDueAt`), karena
  // `@IsDateString` menerima tanggal saja (`2027-02-01`) yang ambigu.
  @IsOptional()
  @IsString({ message: ASSIGNMENT_DUE_AT_MESSAGE })
  @IsIsoDueAt()
  dueAt?: string | null;
}
