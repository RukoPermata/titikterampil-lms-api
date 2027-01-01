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
 * Membuat satu kelas baru (#42). Nama kelas dibersihkan dari spasi berlebih
 * sebelum diperiksa panjangnya, jadi `"  Matematika 12  "` tersimpan sebagai
 * `"Matematika 12"` dan nama yang hanya berisi spasi ditolak.
 */
export class CreateClassDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nama kelas wajib berupa teks.' })
  @Length(3, 255, { message: 'Nama kelas harus 3–255 karakter.' })
  title!: string;

  @IsIn(EDUCATION_LEVELS, { message: LEVEL_MESSAGE })
  level!: EducationLevel;

  // Nilai kelas memakai kosakata baku yang sama dengan profil peserta dan
  // paket tryout (ADR-0002): angka `12` dari klien diterima sebagai `'12'`,
  // lalu dipastikan termasuk jenjang `level` di objek yang sama.
  @ToGradeText()
  @IsIn(GRADES, { message: GRADE_MESSAGE })
  @IsGradeForLevel({ message: GRADE_LEVEL_MESSAGE })
  grade!: Grade;

  // Pengajar pemilik kelas; boleh kosong (kelas tanpa pengajar tetap sah).
  // `null` sama dengan tidak memberi pengajar: `@IsOptional()` melewati
  // pemeriksaan untuk `null` maupun `undefined`, dan layanan memperlakukan
  // keduanya sebagai "tanpa pengajar".
  @IsOptional()
  @IsUUID('4', { message: 'ID pengajar tidak valid.' })
  teacherId?: string | null;
}
