import {
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { classesTable } from './classes.schema';
import { usersTable } from './users.schema';

// Jenis materi satu kelas (#44). Kosakatanya mengikuti mock/aksi frontend
// (`saveMaterial`: "Validasi tipe teks/dokumen/video") dan spesifikasi induk
// ("text, document link, video link"): tiga nilai huruf kecil berbahasa
// Inggris, sama seperti enum `user_role` (`student|teacher|admin`) — bukan
// kalimat tampilan melainkan kode jenis. Layar yang menerjemahkannya menjadi
// "teks", "dokumen", "tautan video".
// - `text`     : isi dibaca langsung dari kolom `content`, tautan kosong.
// - `document` : tautan dokumen (http/https) — `content` boleh sebagai
//                pengantar/ringkasan.
// - `video`    : tautan video (http/https, mis. YouTube) — `content` boleh.
export const materialTypeEnum = pgEnum('material_type', [
  'text',
  'document',
  'video',
]);

// Materi satu kelas (#44): teks, tautan dokumen, atau tautan video yang
// dipublikasikan pengajar kelas itu. Hanya tautan — tidak ada hosting berkas
// atau pipa unggahan (spesifikasi induk: "URLs only").
//
// Urutan materi memakai kolom `position` (bilangan bulat, makin kecil makin
// dulu), bukan `sort_order` milik `tryout_subtests` (#38) yang memakai nomor
// cacah mulai 1 semantik "nomor subtes" — di sini `0` berarti "paling atas"
// dan nilai dapat digeser lewat PATCH. `position` boleh dikirim klien; bila
// tidak, layanan mengisinya dengan `max(position) + 1` (bisa sama antara dua
// INSERT bersamaan — pemutus urutannya `created_at` lalu `id`).
//
// Kaitan jenis dengan `content`/`url` ("teks wajib `content`; dokumen/video
// wajib `url` http/https") dijaga di layanan, bukan CHECK constraint: tidak
// ada tabel lain di repo ini yang memakai `check(` Drizzle, dan aturannya
// butuh pesan galat bahasa Indonesia yang DTO/layanan sudah bisa berikan.
export const classMaterialsTable = pgTable(
  'class_materials',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // Kelas tujuan (FK `classes`). `on delete cascade`: menghapus kelas
    // menghapus materinya — materi tanpa kelas tidak berarti apa-apa.
    classId: uuid('class_id')
      .notNull()
      .references(() => classesTable.id, { onDelete: 'cascade' }),
    // Judul materi, mis. "Ringkasan Limit Fungsi".
    title: varchar('title', { length: 255 }).notNull(),
    // Jenis materi: `text`, `document`, atau `video` (enum `material_type`).
    type: materialTypeEnum('type').notNull(),
    // Isi teks materi — wajib untuk `text`, opsional sebagai pengantar untuk
    // `document`/`video`.
    content: text('content'),
    // Tautan luar — wajib untuk `document`/`video` (http/https), kosong untuk
    // `text`.
    url: text('url'),
    // Urutan tampil di kelas: makin kecil makin dulu; `0` = paling atas.
    position: integer('position').notNull().default(0),
    // Pengajar yang mempublikasikan (FK `users`). `on delete set null`:
    // menghapus akun pengajar tidak boleh menghapus materi kelasnya — materi
    // tetap terbaca tanpa pencatat sampai akun lain diakui. Jejak audit, bukan
    // aturan akses: aturan tulis memeriksa `classes.teacher_id` saat itu.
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
    // "Materi satu kelas, terurut" — kelas adalah kolom pertama, `position`
    // kedua, jadi daftar materi (`GET /api/classes/:id/materials`) dilayani
    // indeks ini tanpa pengurutan terpisah.
    index('class_materials_class_position').on(t.classId, t.position),
  ],
);

export type ClassMaterial = typeof classMaterialsTable.$inferSelect;
export type NewClassMaterial = typeof classMaterialsTable.$inferInsert;
export type MaterialType = (typeof materialTypeEnum.enumValues)[number];
