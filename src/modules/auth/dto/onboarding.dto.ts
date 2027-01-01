import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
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

export const ALLOWED_STREAMS = ['Saintek', 'Soshum', 'Campuran'] as const;
export type StudyStream = (typeof ALLOWED_STREAMS)[number];

export const ALLOWED_READINESS = [
  'Masih mencari arah',
  'Cukup siap',
  'Sangat siap',
] as const;
export type ReadinessLevel = (typeof ALLOWED_READINESS)[number];

/** Data personalisasi awal siswa (Layar 05 / FR-07 & FR-08). */
export class OnboardingDto {
  @IsOptional()
  @IsString()
  @Matches(/^(\+628|628|08)[0-9]{8,12}$/, {
    message: 'Nomor WhatsApp harus diawali 08 atau 628 (10-14 digit).',
  })
  whatsapp?: string;

  @IsOptional()
  @IsIn(EDUCATION_LEVELS, { message: LEVEL_MESSAGE })
  level?: EducationLevel;

  @IsOptional()
  @ToGradeText()
  @IsIn(GRADES, { message: GRADE_MESSAGE })
  @IsGradeForLevel({ message: GRADE_LEVEL_MESSAGE })
  grade?: Grade;

  @IsOptional()
  @IsIn(ALLOWED_STREAMS, {
    message:
      'Rumpun belajar harus salah satu dari Saintek, Soshum, atau Campuran.',
  })
  stream?: StudyStream;

  @IsOptional()
  @IsIn(ALLOWED_READINESS, {
    message:
      'Tingkat kesiapan harus Masih mencari arah, Cukup siap, atau Sangat siap.',
  })
  readiness?: ReadinessLevel;

  @IsOptional()
  @IsArray({ message: 'Target studi harus berupa daftar teks.' })
  @ArrayMaxSize(3, {
    message: 'Maksimal 3 target program studi yang diperbolehkan.',
  })
  @IsString({ each: true })
  @MaxLength(160, { each: true })
  studyTargets?: string[];
}
