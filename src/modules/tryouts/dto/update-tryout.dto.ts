import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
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

export class UpdateTryoutDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  title?: string;

  @IsOptional()
  @IsIn(EDUCATION_LEVELS, { message: LEVEL_MESSAGE })
  level?: EducationLevel;

  @IsOptional()
  @ToGradeText()
  @IsIn(GRADES, { message: GRADE_MESSAGE })
  @IsGradeForLevel({ message: GRADE_LEVEL_MESSAGE })
  grade?: Grade;

  @IsOptional()
  @IsString()
  @MinLength(2)
  subject?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  activePeriod?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  durationMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsBoolean()
  isFree?: boolean;

  @IsOptional()
  @IsIn(['draft', 'published', 'archived'])
  status?: string;
}
