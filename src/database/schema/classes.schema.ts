import { index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
// Jenjang dan tingkat kelas memakai enum yang sama dengan profil peserta
// (`education_level` dan `grade`) supaya "kelas 12" pada kelas dan "12" pada
// profil peserta adalah nilai yang sama persis (ADR-0002). Modul kelas (#42)
// tidak mendefinisikan enum baru, jadi tidak ada dua kosakata yang harus
// diterjemahkan satu sama lain.
import { educationLevelEnum, gradeEnum } from './student-profiles.schema';
import { usersTable } from './users.schema';

// Kelas: satu kelompok belajar dengan satu pengajar pemilik (#42).
// Keanggotaan peserta ada di tabel terpisah `class_enrollments` (#43, ADR-0004)
// — relasi eksplisit, bukan disimpulkan dari jenjang/tingkat kelas ini.
// Belum ada jadwal atau materi; kelas baru berupa nama, jenjang, tingkat,
// dan pengajarnya.
export const classesTable = pgTable(
  'classes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // Nama kelas, mis. "Matematika Persiapan Kelas 12".
    title: varchar('title', { length: 255 }).notNull(),
    // Jenjang pendidikan: SD, SMP, SMA, Umum.
    level: educationLevelEnum('level').notNull(),
    // Tingkat kelas baku ('4'..'12', 'Gap Year', 'Umum'), selalu cocok dengan
    // jenjangnya — dijaga DTO dan layanan lewat `isGradeForLevel`.
    grade: gradeEnum('grade').notNull(),
    // Pengajar pemilik kelas (FK `users`). `on delete set null`: menghapus akun
    // pengajar tidak boleh menghapus kelasnya — kelasnya tetap ada tanpa
    // pengajar sampai admin menugaskan pengganti.
    teacherId: uuid('teacher_id').references(() => usersTable.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Daftar admin menyaring per jenjang dan per pengajar; modul kelas
    // pengajar (#47) akan mencari "kelas milik saya".
    index('classes_level').on(t.level),
    index('classes_teacher_id').on(t.teacherId),
  ],
);

export type Class = typeof classesTable.$inferSelect;
export type NewClass = typeof classesTable.$inferInsert;
