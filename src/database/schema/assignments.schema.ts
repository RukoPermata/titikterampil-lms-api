import {
  index,
  integer,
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
// Nilai dan umpan balik pengajar menempel pada baris `assignment_submissions`
// (#46), bukan tabel penilaian kedua — lihat tabel itu di bawah.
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

// Pengumpulan jawaban peserta untuk satu tugas (#45) sekaligus **permukaan
// penilaiannya** (#46): satu baris per peserta per tugas, berisi jawaban teks,
// nilai pengajar (`score`), umpan balik (`feedback`), dan jejak penilaian
// (`graded_at`, `graded_by`).
//
// Nilai menempel pada baris pengumpulan, **bukan** tabel penilaian kedua: yang
// dinilai adalah jawaban baris ini (bukan sekumpulan jawaban per soal seperti
// esai tryout), dan "satu peserta satu pengumpulan per tugas" (indeks unik di
// bawah) berarti satu baris = satu jawaban = satu nilai. Dengan begitu
// `graded_at IS NULL` / `score IS NULL` langsung berarti "belum dinilai" —
// antrean penilaian pengajar cukup menyaring kolom itu, tanpa tabel atau enum
// status baru. Tiket #46 "different tables, different UX" soal **antrean esai
// tryout** (`essay_submissions` + modul `grading` yang tidak diubah sama
// sekali), bukan soal menambah tabel di sini.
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
    // Nilai pengajar (#46): bilangan bulat 0–100 (rentang yang sama dengan
    // nilai tryout dan `max_score` esai), **boleh `null`** = belum dinilai.
    // Bukan `NOT NULL DEFAULT 0`: nol adalah nilai sah (peserta menjawab
    // seluruhnya salah), jadi "belum dinilai" tidak boleh disamarkan sebagai 0
    // — itulah perbedaan yang dijaga halaman siswa ("belum dinilai" vs "nilai
    // 0") dan antrean pengajar (`graded=false` = `score IS NULL`). Rentangnya
    // dijaga DTO + layanan (`resolveGradeScore`), bukan CHECK constraint —
    // repo ini tidak memakai CHECK di tabel mana pun.
    score: integer('score'),
    // Umpan balik pengajar (#46): teks bebas, **boleh `null`** — dinilai tanpa
    // komentar tetap sah, walau body `PATCH .../grade` mewajibkan kuncinya ada
    // (`feedback: ""` untuk tanpa komentar; lihat README modul).
    feedback: text('feedback'),
    // Waktu penilaian terakhir (#46). `null` = belum dinilai. Menilai ulang
    // menimpanya dengan waktu sekarang, sama seperti `graded_by`.
    gradedAt: timestamp('graded_at', { withTimezone: true }),
    // Pengajar yang menilai (FK `users`). `on delete set null`: menghapus akun
    // pengajar tidak menghapus nilai peserta — nilainya tetap, jejak penilainya
    // yang dikosongkan. Jejak audit, **bukan** aturan akses: aturan menilai
    // memeriksa `classes.teacher_id` saat itu.
    gradedBy: uuid('graded_by').references(() => usersTable.id, {
      onDelete: 'set null',
    }),
    // Waktu perubahan terakhir baris (PATCH jawaban maupun PATCH nilai).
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
    // Antrean penilaian pengajar (#46): "pengumpulan satu tugas yang belum
    // dinilai" = `assignment_id = ? AND score IS NULL`. Kolom `score` ikut di
    // indeks supaya daftar pengumpulan satu tugas (yang juga disaring
    // `graded=true|false`) tetap terlayani saat tabel membesar.
    index('assignment_submissions_assignment_score').on(
      t.assignmentId,
      t.score,
    ),
  ],
);

export type Assignment = typeof assignmentsTable.$inferSelect;
export type NewAssignment = typeof assignmentsTable.$inferInsert;
export type AssignmentSubmission =
  typeof assignmentSubmissionsTable.$inferSelect;
export type NewAssignmentSubmission =
  typeof assignmentSubmissionsTable.$inferInsert;
