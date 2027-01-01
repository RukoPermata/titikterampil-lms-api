import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { classesTable } from './classes.schema';
import { usersTable } from './users.schema';

// Tugas satu kelas (#45): judul, petunjuk (instructions), dan tenggat (due_at)
// yang dibuat pengajar pemilik kelas. Pengumpulan jawaban peserta ada di tabel
// terpisah `assignment_submissions` (berkas ini juga) — satu tugas bisa
// dikumpulkan banyak peserta.
//
// Sengaja **bukan** tabel `essay_submissions` (antrean esai tryout): bentuknya
// berbeda, dan antrean penilaian tryout yang sudah berjalan tidak dirombak
// untuk melayani tugas kelas (tiket #46: "different tables, different UX").
//
// Kolom nilai & umpan balik **belum** ada di sini — itu milik tiket #46
// (penilaian tugas), yang menambahkan `score`, `feedback`, `graded_at`,
// `graded_by` ke `assignment_submissions`.
export const assignmentsTable = pgTable(
  'assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // Kelas pemilik tugas (FK `classes`). `on delete cascade`: menghapus kelas
    // menghapus tugasnya — tugas tanpa kelas tidak berarti apa-apa.
    classId: uuid('class_id')
      .notNull()
      .references(() => classesTable.id, { onDelete: 'cascade' }),
    // Judul tugas, mis. "Latihan persamaan linear".
    title: varchar('title', { length: 255 }).notNull(),
    // Petunjuk pengerjaan — wajib diisi: tugas tanpa petunjuk tidak bisa
    // dikerjakan peserta, dan tiket #45 menyebut petunjuk sebagai bagian dari
    // yang dibuat pengajar bersama judul dan tenggat.
    instructions: text('instructions').notNull(),
    // Tenggat pengumpulan (timestamptz). **Boleh kosong** (`null` = tanpa
    // tenggat): pengajar mungkin mempublikasikan tugas yang tenggatnya belum
    // diputuskan, dan memaksa nilai berisi akan menggagalkan pembuatan tugas
    // hanya karena tanggalnya belum ada. Aksinya (`saveAssignment` di frontend)
    // memperlakukan `dueAt` sebagai bagian kontrak tetapi belum mewajibkannya;
    // Bila diisi, lewat tenggat membuat pengumpulan ditolak 400 (lihat modul
    // `assignments`).
    dueAt: timestamp('due_at', { withTimezone: true }),
    // Pengajar yang membuat (FK `users`). `on delete set null`: menghapus akun
    // pengajar tidak boleh menghapus tugas kelasnya — tugas tetap terbaca tanpa
    // pencatat. Jejak audit, bukan aturan akses: aturan tulis memeriksa
    // `classes.teacher_id` saat itu.
    createdBy: uuid('created_by').references(() => usersTable.id, {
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
    // "Tugas satu kelas, terurut tenggat" — kelas adalah kolom pertama, tenggat
    // kedua, jadi daftar tugas kelas (`GET /api/classes/:id/assignments`) memakai
    // indeks ini (tenggat NULL diurutkan paling akhir oleh `NULLS LAST` di query).
    index('assignments_class_due_at').on(t.classId, t.dueAt),
  ],
);

// Pengumpulan jawaban peserta untuk satu tugas (#45): satu baris per peserta per
// tugas, berisi jawaban teks. Nilai dan umpan balik pengajar menyusul di tiket
// #46 — **jangan** menambah kolom itu di sini; #46 menambah `score`,
// `feedback`, `graded_at`, `graded_by` ke tabel ini tanpa mengubah tabel lain.
//
// Batasan unik `(assignment_id, student_id)`: satu peserta mengumpulkan satu
// tugas paling banyak sekali. Mengubah jawaban adalah `PATCH` pada baris yang
// sama (aturan revisi: boleh selama tugas belum lewat tenggat), bukan baris
// kedua — sehingga "jawaban saya untuk tugas ini" selalu satu baris.
export const assignmentSubmissionsTable = pgTable(
  'assignment_submissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // Tugas yang dikumpulkan (FK `assignments`). `on delete cascade`: menghapus
    // tugas menghapus pengumpulannya.
    assignmentId: uuid('assignment_id')
      .notNull()
      .references(() => assignmentsTable.id, { onDelete: 'cascade' }),
    // Peserta yang mengumpulkan (FK `users`). `on delete cascade`: menghapus
    // akun peserta (mis. akun uji) ikut menghapus pengumpulannya.
    studentId: uuid('student_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    // Jawaban teks peserta — wajib diisi (layanan menolak jawaban kosong/
    // spasi saja dengan 400 sebelum INSERT).
    answer: text('answer').notNull(),
    // Waktu pengumpulan pertama. `PATCH` jawaban tidak mengubah kolom ini
    // (kapan pertama kali dikumpulkan tetap tercatat); `updated_at` yang
    // bergerak.
    submittedAt: timestamp('submitted_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Waktu perubahan terakhir jawaban (PATCH).
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Batasan kepemilikan: satu peserta satu pengumpulan per tugas (#45).
    // Juga melayani "pengumpulan satu tugas" (tugas adalah kolom pertama) untuk
    // daftar pengumpulan pengajar dan `GET .../submissions/me` (dua kolom).
    uniqueIndex('assignment_submissions_assignment_student_unique').on(
      t.assignmentId,
      t.studentId,
    ),
    // "Pengumpulan milik seorang peserta" — halaman tugas siswa (#45) dan
    // antrean penilaian pengajar (#46) mencari lewat `student_id`.
    index('assignment_submissions_student_id').on(t.studentId),
  ],
);

export type Assignment = typeof assignmentsTable.$inferSelect;
export type NewAssignment = typeof assignmentsTable.$inferInsert;
export type AssignmentSubmission =
  typeof assignmentSubmissionsTable.$inferSelect;
export type NewAssignmentSubmission =
  typeof assignmentSubmissionsTable.$inferInsert;
