import { IsIn, IsOptional, IsString, IsUUID } from 'class-validator';
import {
  EDUCATION_LEVELS,
  GRADE_MESSAGE,
  GRADES,
  ToGradeText,
  LEVEL_MESSAGE,
  type EducationLevel,
  type Grade,
} from '../../../common/grades';

/**
 * Filter daftar kelas (`GET /api/classes`) — mengikuti `classesQuery` di
 * frontend (`level`, `grade`, `teacherId`) ditambah pencarian judul `q`.
 *
 * Nilai `level`/`grade` yang tidak dikenal ditolak 400 (sama seperti mock
 * frontend yang menolak pilihan filter di luar daftar), bukan diabaikan
 * diam-diam. Pasangan jenjang-kelas tidak diperiksa di sini: menyaring
 * `level=SMA&grade=4` hanyalah hasil kosong, bukan masukan salah.
 */
export class QueryClassesDto {
  @IsOptional()
  @IsIn(EDUCATION_LEVELS, { message: LEVEL_MESSAGE })
  level?: EducationLevel;

  @IsOptional()
  @ToGradeText()
  @IsIn(GRADES, { message: GRADE_MESSAGE })
  grade?: Grade;

  @IsOptional()
  @IsUUID('4', { message: 'ID pengajar tidak valid.' })
  teacherId?: string;

  @IsOptional()
  @IsString()
  q?: string;
}
