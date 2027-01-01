import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { ANSWER_MESSAGE, MAX_ANSWER_LENGTH } from '../assignment-rules';

/**
 * Mengumpulkan jawaban teks satu tugas (#45) — body
 * `POST /api/assignments/:assignmentId/submissions`.
 *
 * Bentuknya mengikuti aksi frontend `submitAssignment(assignmentId, answer)`:
 * hanya `answer` (id tugas ada di URL, peserta dari sesi). Jawaban di-trim dan
 * wajib berisi, maksimal 10000 karakter.
 *
 * Mengirim jawaban ke tugas yang sudah dikumpulkan bukan `POST` kedua —
 * `POST` kedua dijawab 409; jawaban baru dikirim lewat
 * `PATCH /api/assignments/:assignmentId/submissions/me` pada baris yang sama.
 */
export class SubmitAssignmentDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: ANSWER_MESSAGE })
  @Length(1, MAX_ANSWER_LENGTH, { message: ANSWER_MESSAGE })
  answer!: string;
}

/**
 * Mengubah jawaban yang sudah dikumpulkan (#45) — body
 * `PATCH /api/assignments/:assignmentId/submissions/me`.
 *
 * **Satu** pengumpulan per peserta per tugas; mengirim ulang jawaban adalah
 * PATCH pada baris yang sama (aturan revisi: boleh selama tugas belum lewat
 * tenggat, 400 `Tenggat tugas sudah lewat.` bila sudah).
 */
export class UpdateSubmissionDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: ANSWER_MESSAGE })
  @Length(1, MAX_ANSWER_LENGTH, { message: ANSWER_MESSAGE })
  answer!: string;
}
