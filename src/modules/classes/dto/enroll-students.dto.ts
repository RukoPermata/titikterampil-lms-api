import { IsArray, IsUUID, ArrayNotEmpty } from 'class-validator';

/**
 * Mendaftarkan peserta ke kelas (#43) — body `POST /api/classes/:id/students`.
 *
 * Berbentuk array `studentIds` (bukan satu id) karena aksi frontend
 * `assignClassMembers(classId, studentIds, ...)` di lms-web memilih beberapa
 * peserta sekaligus, dan mendaftarkan satu peserta hanyalah array berisi satu.
 *
 * DTO memeriksa bentuknya saja (array tidak kosong, tiap id uuid); keberadaan
 * akun, peran `student`, dan keberadaan kelas diperiksa `ClassesService` — id
 * yang bukan uuid juga ditolak lagi di layanan karena layanan bisa dipanggil
 * tanpa lewat HTTP.
 */
export class EnrollStudentsDto {
  @IsArray({ message: 'studentIds harus berupa array ID peserta.' })
  @ArrayNotEmpty({ message: 'Pilih minimal satu peserta.' })
  @IsUUID('4', {
    each: true,
    message: 'ID peserta tidak valid.',
  })
  studentIds!: string[];
}
