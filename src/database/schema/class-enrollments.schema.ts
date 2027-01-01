import {
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { classesTable } from './classes.schema';
import { usersTable } from './users.schema';

// Pendaftaran peserta ke kelas (#43): relasi **eksplisit** antara satu kelas
// dan satu peserta. Keanggotaan tidak pernah disimpulkan dari jenjang/tingkat
// profil peserta (ADR-0004) — baris di tabel ini satu-satunya sumber "peserta
// ini anggota kelas itu", jadi mengubah profil tidak mengubah keanggotaan.
//
// Satu pasangan (kelas, peserta) hanya boleh tercatat sekali: indeks unik
// `class_enrollments_class_student_unique` adalah batasan keanggotaan itu dan
// sekaligus sasaran `ON CONFLICT DO NOTHING` saat mendaftarkan ulang (idempoten).
export const classEnrollmentsTable = pgTable(
  'class_enrollments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // Kelas tujuan (FK `classes`). `on delete cascade`: menghapus kelas
    // menghapus keanggotaannya — pendaftaran tanpa kelas tidak berarti apa-apa.
    classId: uuid('class_id')
      .notNull()
      .references(() => classesTable.id, { onDelete: 'cascade' }),
    // Peserta anggota kelas (FK `users`). `on delete cascade`: menghapus akun
    // peserta (mis. akun uji) ikut melepas keanggotaannya.
    studentId: uuid('student_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    // Admin yang mendaftarkan/menghapus; `null` bila akun admin penghapus
    // kelak dihapus (`on delete set null`). Jejak audit, bukan aturan akses.
    enrolledBy: uuid('enrolled_by').references(() => usersTable.id, {
      onDelete: 'set null',
    }),
    enrolledAt: timestamp('enrolled_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Batasan keanggotaan: satu peserta sekali per kelas (tiket #43). Juga
    // melayani "daftar peserta satu kelas" (kelas adalah kolom pertama).
    uniqueIndex('class_enrollments_class_student_unique').on(
      t.classId,
      t.studentId,
    ),
    // "Kelas milik seorang peserta" — daftar kelas peserta (#44) dan kelas
    // yang saya ajar (#47) mencari lewat `student_id`.
    index('class_enrollments_student_id').on(t.studentId),
  ],
);

export type ClassEnrollment = typeof classEnrollmentsTable.$inferSelect;
export type NewClassEnrollment = typeof classEnrollmentsTable.$inferInsert;
