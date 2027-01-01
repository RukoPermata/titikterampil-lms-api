import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import {
  EDUCATION_LEVELS,
  GRADE_LEVEL_MESSAGE,
  GRADE_MESSAGE,
  GRADES,
  IsGradeForLevel,
  LEVEL_MESSAGE,
  ToGradeText,
  type EducationLevel,
  type Grade,
} from '../../../common/grades';

/**
 * Perubahan sebagian satu kelas (#42) — dipakai admin untuk mengubah nama,
 * jenjang, tingkat, dan/atau menugaskan pengajar.
 *
 * Karena `level` dan `grade` sama-sama opsional, `@IsGradeForLevel` di sini
 * meloloskan apa pun bila `level` tidak dikirim. Pasangan efektif (nilai DTO
 * atau baris tersimpan) diperiksa ulang oleh `ClassesService.update` — pola
 * yang sama dengan `UpdateTryoutDto` (ADR-0002).
 *
 * Menugaskan pengajar cukup lewat `PATCH /api/classes/:id` dengan `teacherId`;
 * mengirim `teacherId: null` melepas pengajar dari kelas.
 */
export class UpdateClassDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nama kelas wajib berupa teks.' })
  @Length(3, 255, { message: 'Nama kelas harus 3–255 karakter.' })
  title?: string;

  @IsOptional()
  @IsIn(EDUCATION_LEVELS, { message: LEVEL_MESSAGE })
  level?: EducationLevel;

  @IsOptional()
  @ToGradeText()
  @IsIn(GRADES, { message: GRADE_MESSAGE })
  @IsGradeForLevel({ message: GRADE_LEVEL_MESSAGE })
  grade?: Grade;

  // `null` berarti melepas pengajar; `undefined` (tidak dikirim) membiarkan
  // penugasan yang tersimpan apa adanya.
  @IsOptional()
  @IsUUID('4', { message: 'ID pengajar tidak valid.' })
  teacherId?: string | null;
}
