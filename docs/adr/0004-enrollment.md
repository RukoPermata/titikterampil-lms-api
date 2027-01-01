# 0004 — Model pendaftaran (enrollment)

Date: 2027-01-02

## Konteks

Sebelum #43 tidak ada cara sama sekali untuk menyatakan "peserta ini anggota
kelas itu": kelas (#42) hanya menyimpan nama, jenjang, tingkat, dan pengajar,
dan tidak ada tabel relasi kelas ↔ peserta. Spesifikasi induk (#29, *Stage 6 —
Learning half*) menyebut dua hal yang harus diputuskan bersamaan:

- keanggotaan harus berupa **record eksplisit** kelas ↔ peserta dengan
  **batasan unik**;
- keanggotaan **sengaja tidak disimpulkan** dari kecocokan jenjang dan
  tingkat profil peserta dengan jenjang dan tingkat kelas, karena perbandingan
  itu rapuh dan akan berubah diam-diam saat profil disunting (peserta yang
  naik kelas atau mengubah jenjangnya akan hilang dari kelas tanpa ada yang
  memutuskan demikian).

Konteks yang memicu kedua hal itu: `matchStudentToClass` di
`src/common/grades.ts` (ADR-0002) sudah bisa membandingkan jenjang-kelas
profil dengan jenjang-kelas kelas, dan aksi placeholder frontend
`assignClassMembers(classId, studentIds, teacherId)` di lms-web menyimpan
"TODO: Cocokkan jenjang/tingkat kelas setiap siswa dengan kelas tujuan".
Pertanyaan yang terbuka: apakah perbandingan itu dipakai untuk *membentuk*
keanggotaan, dan bila jenjang tidak cocok, apakah pendaftaran ditolak?

`docs/agents/domain.md` menunjuk repo backend sebagai tempat ADR; ADR-0001
(migrasi), ADR-0002 (representasi kelas), dan ADR-0003 (penilaian) sudah ada.
Spesifikasi menyebut "the enrollment model" sebagai salah satu dari empat ADR
lintas-potong yang harus ditulis sebelum kode.

## Keputusan

**Keanggotaan peserta adalah baris di tabel `class_enrollments`, ditulis oleh
admin, bukan hasil perbandingan jenjang/tingkat.** Implementasinya:

1. **Tabel `class_enrollments`** (`src/database/schema/class-enrollments.schema.ts`):
   `id` uuid pk, `class_id` FK `classes` (`ON DELETE CASCADE`), `student_id`
   FK `users` (`ON DELETE CASCADE`), `enrolled_by` FK `users`
   (`ON DELETE SET NULL`, admin yang mendaftarkan — jejak audit), `enrolled_at`
   timestamptz default `now()`. Dua indeks: **unique index
   `class_enrollments_class_student_unique` pada `(class_id, student_id)`** —
   satu peserta menjadi anggota satu kelas paling banyak sekali, batasan yang
   diminta tiket — dan `class_enrollments_student_id` pada `student_id` untuk
   "kelas milik seorang peserta" (#44) dan "kelas yang saya ajar" (#47).
2. **Satu-satunya sumber keanggotaan adalah tabel itu.** `GET
   /api/classes/:id/students` membaca `class_enrollments` (JOIN `users` untuk
   nama/email, LEFT JOIN `student_profiles` untuk jenjang/tingkat profil);
   tidak ada endpoint atau query yang *menyimpulkan* peserta dari
   `student_profiles.level`/`grade` yang cocok dengan `classes.level`/`grade`.
   Peserta yang jenjangnya cocok tetapi tidak pernah didaftarkan **tidak
   muncul**; peserta yang jenjangnya tidak cocok tetapi didaftarkan **muncul**.
   Mengubah profil peserta tidak mengubah keanggotaan.
3. **Pendaftaran adalah tindakan admin yang eksplisit.** `POST
   /api/classes/:id/students` (admin, body `{ studentIds: [uuid, ...] }`) dan
   `DELETE /api/classes/:id/students/:studentId` (admin). Membaca daftar peserta
   terbuka untuk sesi mana pun (sama dengan aturan baca kelas, #42): layar
   admin dan monitoring pengajar (#47) sama-sama membutuhkannya.
4. **Jenjang/tingkat yang tidak cocok tidak menolak pendaftaran.** Admin boleh
   mendaftarkan peserta ke kelas mana pun (mis. peserta SMP 9 ke kelas SMA 12
   untuk persiapan, atau peserta yang belum mengisi profil). Tiket hanya
   melarang **menyimpulkan** keanggotaan dari perbandingan itu; ia tidak
   melarang admin memutuskan keanggotaan yang melampaui perbandingan.
   Ketidakcocokan **dilaporkan, bukan dijadikan galat**: setiap baris daftar
   peserta membawa `level`, `grade` profil saat ini dan `levelMismatch`
   (hasil `matchStudentToClass`), sehingga layar admin bisa menampilkan
   peringatan "jenjang tidak sesuai" tanpa server memblokir keputusan admin.
   Menolak 400 akan membuat admin tidak bisa mendaftarkan peserta transfer,
   peserta yang akan naik kelas, atau peserta yang profilnya belum lengkap;
   diam-diam menerima tanpa penanda akan menyembunyikan ketidakcocokan dari
   admin. Menerima + menandai adalah satu-satunya pilihan yang tetap
   menghormati "keputusan admin" sekaligus "jangan diam tentang
   ketidakcocokan".
5. **Pendaftaran idempoten.** `INSERT ... ON CONFLICT DO NOTHING` pada indeks
   unik; peserta yang sudah terdaftar tidak 409 — jawabannya memisahkan `added`
   dari `skipped`. Daftar `studentIds` yang berurutan mencerminkan aksi
   frontend `assignClassMembers(classId, studentIds, ...)` (pilih beberapa
   sekaligus); mendaftarkan satu peserta adalah array berisi satu. Id berulang
   dalam satu permintaan dihitung sekali. Semua id diperiksa (uuid, akun ada,
   peran `student`, kelas ada) **sebelum** satu baris pun ditulis, supaya
   daftar yang berisi satu akun salah tidak terdaftar sebagian:
   bukan peserta (pengajar/admin) → 400 `Akun yang dipilih bukan peserta.`,
   akun tidak ada → 404 `Peserta tidak ditemukan.`, kelas tidak ada → 404.
6. **Melepas peserta** (`DELETE /api/classes/:id/students/:studentId`) → 404
   bila keanggotaannya tidak ada: melepas keanggotaan yang tidak ada bukan
   operasi berhasil. Menghapus kelas atau akun peserta ikut melepas
   keanggotaannya (`ON DELETE CASCADE`).

## Konsekuensi

- `drizzle/20270101203940_baseline/migration.sql` dibuat ulang dari skema
  (ADR-0001): tabel ke-14 `class_enrollments` beserta indeks unik
  `(class_id, student_id)`, indeks `student_id`, dan tiga FK. Tidak ada enum
  baru. `src/database/migrations.spec.ts` mengunci tabel, indeks unik,
  indeks `student_id`, dan dua FK `ON DELETE CASCADE` tersebut.
- Daftar peserta hanya berisi yang terdaftar. Data lama tidak dimigrasi: tidak
  ada data produksi, dan tidak ada cara yang benar untuk menebak keanggotaan
  dari jenjang/tingkat tanpa menghidupkan lagi persis perbandingan yang ADR ini
  tolak. Kelas yang ada kosong anggota sampai admin mendaftarkan peserta.
- `matchStudentToClass` (ADR-0002) tetap dipakai — tetapi hanya untuk
  **melaporkan** (`levelMismatch` di `GET /api/classes/:id/students`), bukan
  untuk menentukan keanggotaan. Perbandingan yang sama tidak pernah memfilter
  daftar peserta.
- Menyunting profil peserta (jenjang/tingkat) tidak lagi berisiko mengubah
  keanggotaan kelas: `levelMismatch` bisa berubah, keanggotaannya tidak.
- Bentuk respons peserta kelas: `{ studentId, fullname, email, level, grade,
  levelMismatch, enrolledAt }`; `level`/`grade` `null` bila profil belum dibuat
  (LEFT JOIN `student_profiles` — peserta tanpa profil tetap anggota kelas).
  `POST .../students` menjawab `{ status: 'success', message, added, skipped,
  data }` dengan `data` berbentuk sama dengan `GET .../students`;
  `DELETE .../students/:studentId` menjawab `{ message, data }` dengan baris
  keanggotaan yang dihapus.
- Pengajar belum bisa mendaftarkan atau melepas peserta kelasnya sendiri
  (tulis hanya admin, #43). Bila #47 kelak memberi pengajar hak mengelola
  anggota kelas yang dia ajar, itu perubahan otorisasi di atas tabel yang sama,
  bukan perubahan model.
- `docs/adr/0001` dan `README.md` modul `classes` diperbarui dengan
  keanggotaan peserta; berkas ini menggantikan tidak ada ADR lain — ia ADR
  keempat yang disebut spesifikasi induk.

## Terkait

ADR-0001 (migrasi baseline), ADR-0002 (representasi kelas — `matchStudentToClass`
yang di sini hanya dipakai untuk `levelMismatch`), ADR-0003 (penilaian v1).
Tiket #43 (model pendaftaran), #42 (kelas), #44 (kelas peserta), #47 (kelas
pengajar). Spesifikasi induk: #29.
