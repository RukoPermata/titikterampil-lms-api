import { Transform } from 'class-transformer';
import { IsOptional, IsString, Length, ValidateIf } from 'class-validator';
import {
  ASSIGNMENT_DUE_AT_MESSAGE,
  ASSIGNMENT_INSTRUCTIONS_MESSAGE,
  ASSIGNMENT_TITLE_MESSAGE,
} from '../assignment-rules';
import { IsIsoDueAt } from './is-iso-due-at';

/**
 * Perubahan sebagian satu tugas kelas (#45) — body
 * `PATCH /api/classes/:id/assignments/:assignmentId`.
 *
 * Semua field opsional. `dueAt: null` menghapus tenggat; `dueAt` yang tidak
 * dikirim membiarkan tenggat tersimpan apa adanya. `instructions` yang dikirim
 * harus tetap berisi (petunjuk kosong tidak sah baik untuk membuat maupun
 * mengubah).
 */
export class UpdateAssignmentDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Judul tugas wajib berupa teks.' })
  @Length(3, 255, { message: ASSIGNMENT_TITLE_MESSAGE })
  title?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: ASSIGNMENT_INSTRUCTIONS_MESSAGE })
  @Length(1, 5000, { message: ASSIGNMENT_INSTRUCTIONS_MESSAGE })
  instructions?: string;

  // `null` = hapus tenggat (tugas tanpa tenggat); string = tenggat ISO 8601
  // dengan zona waktu. `undefined` = tidak dikirim (pertahankan nilai lama).
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: ASSIGNMENT_DUE_AT_MESSAGE })
  @IsIsoDueAt()
  dueAt?: string | null;
}
