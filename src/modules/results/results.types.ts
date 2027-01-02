import type { AuthenticatedUser } from '../../common/auth';

/**
 * Pemanggil yang meminta rekap/monitoring (#47): identitas sesi (`id` dan
 * `role`). `id` dipakai untuk memeriksa kepemilikan kelas
 * (`classes.teacher_id`) dan filter `teacherId` daftar kelas yang diajar.
 */
export type ResultsActor = Pick<AuthenticatedUser, 'id' | 'role'>;
