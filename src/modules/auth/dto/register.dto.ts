import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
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

export type { EducationLevel, Grade };

/** Data input yang divalidasi otomatis oleh ValidationPipe saat registrasi siswa. */
export class RegisterDto {
  @IsString()
  @IsNotEmpty({ message: 'Nama lengkap wajib diisi.' })
  @MaxLength(255)
  fullname: string;

  @IsEmail({}, { message: 'Format alamat email tidak valid.' })
  email: string;

  @IsString()
  @MinLength(8, { message: 'Kata sandi minimal 8 karakter.' })
  @Matches(/[!@#$%^&*(),.?":{}|<>_\-+=[\]\\/`~]/, {
    message: 'Kata sandi wajib mengandung minimal satu simbol khusus.',
  })
  password: string;

  @IsString()
  @Matches(/^(\+628|628|08)[0-9]{8,12}$/, {
    message: 'Nomor WhatsApp harus diawali 08 atau 628 (10-14 digit).',
  })
  whatsapp: string;

  @IsIn(EDUCATION_LEVELS, { message: LEVEL_MESSAGE })
  level: EducationLevel;

  @ToGradeText()
  @IsIn(GRADES, { message: GRADE_MESSAGE })
  @IsGradeForLevel({ message: GRADE_LEVEL_MESSAGE })
  grade: Grade;
}
