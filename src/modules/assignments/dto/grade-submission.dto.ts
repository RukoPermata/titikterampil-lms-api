import { Transform } from 'class-transformer';
import { IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import {
  FEEDBACK_MESSAGE,
  GRADE_SCORE_MESSAGE,
  MAX_FEEDBACK_LENGTH,
  MAX_GRADE_SCORE,
  MIN_GRADE_SCORE,
} from '../assignment-rules';

/**
 * Menilai satu pengumpulan tugas (#46) — body
 * `PATCH /api/assignments/:assignmentId/submissions/:submissionId/grade`.
 *
 * Bentuknya mengikuti aksi frontend
 * `gradeSubmission(submissionId, score, feedback)`: id pengumpulan ada di URL,
 * nilai dan umpan balik di body. Kedua kunci **wajib ada**:
 * - `score` bilangan bulat 0–100 inklusif; nol sah (`nilai nol sah` di
 *   `gradeSubmission`), `null`/tidak dikirim ditolak — "tidak memberi nilai"
 *   bukan 0;
 * - `feedback` teks yang di-trim, **boleh string kosong** (menilai tanpa
 *   komentar; tersimpan `null`), maksimal 2000 karakter. `feedback` yang tidak
 *   dikirim atau bukan teks ditolak, karena `gradeSubmission` menolak
 *   `typeof feedback !== 'string'`.
 *
 * `gradedBy`/`gradedAt` tidak ada di body: penilainya dari sesi
 * (`@CurrentUser()`), waktunya dari server.
 */
export class GradeSubmissionDto {
  @IsInt({ message: GRADE_SCORE_MESSAGE })
  @Min(MIN_GRADE_SCORE, { message: GRADE_SCORE_MESSAGE })
  @Max(MAX_GRADE_SCORE, { message: GRADE_SCORE_MESSAGE })
  score!: number;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: FEEDBACK_MESSAGE })
  @MaxLength(MAX_FEEDBACK_LENGTH, { message: FEEDBACK_MESSAGE })
  feedback!: string;
}
