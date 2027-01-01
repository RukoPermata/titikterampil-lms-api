import { IsIn, IsOptional } from 'class-validator';
import { GRADED_FILTER_MESSAGE } from '../assignment-rules';

/**
 * Query daftar pengumpulan satu tugas (#46) —
 * `GET /api/assignments/:assignmentId/submissions?graded=false`.
 *
 * `graded` opsional: `false` = hanya pengumpulan yang **belum dinilai**
 * (`score IS NULL`) — antrean penilaian pengajar; `true` = hanya yang sudah
 * dinilai; tidak dikirim = semuanya. Nilai selain `"true"`/`"false"` ditolak
 * 400 `Filter graded harus berupa true atau false.`
 *
 * `@IsIn` memeriksa teksnya persis seperti yang datang dari query string
 * (tanpa transformasi boolean yang menerima `"1"`/`"ya"`), dan layanan
 * memeriksa ulang lewat `parseGradedFilter` untuk pemanggilan tanpa HTTP.
 */
export class ListSubmissionsQueryDto {
  @IsOptional()
  @IsIn(['true', 'false'], { message: GRADED_FILTER_MESSAGE })
  graded?: string;
}
