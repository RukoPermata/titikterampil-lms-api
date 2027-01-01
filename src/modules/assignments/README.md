# API tugas kelas & pengumpulan (`assignments`)

Dua prefix: `/api/classes/:id/assignments` (tugas milik satu kelas) dan `/api/assignments/:assignmentId` (satu tugas dan pengumpulannya). Modul ini memegang **tugas kelas** (#45): pengajar pemilik kelas membuat tugas dengan judul, petunjuk, dan tenggat; peserta yang terdaftar di kelas itu mengumpulkan **jawaban teks**; pengumpulannya tersimpan dan terbaca oleh peserta itu sendiri maupun pengajarnya.

Modulnya berdiri sendiri (`src/modules/assignments/`) dengan dua controller — `ClassAssignmentsController` (prefix `classes`, sejajar materi #44) dan `AssignmentsController` (prefix `assignments`). Rute tingkat tugas dipisah karena halaman tugas siswa (P12) hanya membawa id tugasnya, dan layar pengajar (#47) memakai rute yang sama untuk detail tugas.

**Bukan** tabel `essay_submissions` dan bukan modul `grading`: pengumpulan tugas kelas punya bentuk dan UX sendiri (tiket #46: _"different tables, different UX"_) — antrean penilaian esai tryout yang sudah berjalan tidak dirombak untuk melayaninya.

## Tabel `assignments`

| Kolom                      | Isi                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `id`                       | uuid                                                                                          |
| `class_id`                 | FK `classes`, `ON DELETE CASCADE` — menghapus kelas menghapus tugasnya                        |
| `title`                    | judul tugas, `varchar(255)`, wajib (3–255 karakter setelah spasi berlebih dibuang)            |
| `instructions`             | petunjuk pengerjaan, `text NOT NULL`, wajib berisi (di-trim)                                  |
| `due_at`                   | tenggat, `timestamptz`, **boleh `null`** (tugas tanpa tenggat)                                |
| `created_by`               | pengajar yang membuat (FK `users`, `ON DELETE SET NULL`); jejak audit, **bukan** aturan akses |
| `created_at`, `updated_at` | waktu                                                                                         |

Indeks `assignments_class_due_at` pada `(class_id, due_at)` melayani "tugas satu kelas, terurut tenggat" — kelas kolom pertama, tenggat kolom kedua. Tidak ada enum baru: tugas belum punya status (penilaian #46 menambah `score`/`feedback`/`graded_at` nanti, bukan enum status di sini).

### Mengapa tenggat boleh kosong

Tiket #45 menyebut tenggat sebagai bagian dari yang dibuat pengajar, dan aksi frontend `saveAssignment({ classId, title, instructions, dueAt })` membawa `dueAt` sebagai kontrak — tetapi **tidak mewajibkannya** (`TODO: Validasi instruksi dan tenggat ISO`). Pengajar bisa mempublikasikan tugas yang tenggatnya belum diputuskan; memaksa kolom `NOT NULL` akan menggagalkan pembuatan tugas hanya karena tanggalnya belum ada, dan tidak ada satu pun kebutuhan produk yang menuntut tenggat hadir saat tugas dibuat. Bila **diisi**, tenggat harus tanggal-waktu ISO 8601 dengan zona waktu (`2027-01-03T23:59:00Z` atau `2027-01-04T06:59:00+07:00`; **tanggal saja** `2027-01-03` ditolak — jam berapa berakhirnya harus jelas, dan `new Date('2027-01-03')` diurai sebagai tengah malam UTC yang membingungkan pengajar di WIB). `PATCH { "dueAt": null }` menghapus tenggat. Tenggat `null` berarti tugas tanpa tenggat: pengumpulan tidak pernah ditolak karena waktu. `due_at` sengaja **tidak** diberi `NOT NULL` kelak hanya bila produk menuntut tenggat wajib — itu perubahan kontrak tersendiri, bukan tambahan dari tiket ini.

## Tabel `assignment_submissions`

| Kolom           | Isi                                                                             |
| --------------- | ------------------------------------------------------------------------------- |
| `id`            | uuid                                                                            |
| `assignment_id` | FK `assignments`, `ON DELETE CASCADE`                                           |
| `student_id`    | FK `users`, `ON DELETE CASCADE`                                                 |
| `answer`        | jawaban teks peserta, `text NOT NULL`, wajib berisi (di-trim, 1–10000 karakter) |
| `submitted_at`  | waktu pengumpulan pertama (`PATCH` tidak menimpanya)                            |
| `updated_at`    | waktu perubahan jawaban terakhir                                                |

Indeks: **unique index `assignment_submissions_assignment_student_unique` pada `(assignment_id, student_id)`** — satu peserta satu pengumpulan per tugas — dan `assignment_submissions_student_id` pada `student_id` untuk "pengumpulan milik seorang peserta" (#45) dan antrean penilaian pengajar (#46).

**Kolom penilaian belum ada di sini.** Tiket #46 (nilai + umpan balik + `graded_at`/`graded_by`) menambahkan kolomnya ke tabel ini dan field-nya ke `SubmissionView`; #45 sengaja tidak menghidupkan permukaan penilaian apa pun (tidak ada endpoint nilai, tidak ada `status` keterlambatan). Bentuk `answer text NOT NULL` menjaga satu baris = satu jawaban; penilaian nanti menempel pada baris yang sama, bukan tabel kedua.

## Endpoint

| Metode dan path                                       | Akses                         | Hasil                                                                                       |
| ----------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------- |
| `GET /api/classes/:id/assignments`                    | sesi                          | daftar tugas kelas, terurut `dueAt` (tanpa tenggat paling akhir) lalu `createdAt` lalu `id` |
| `POST /api/classes/:id/assignments`                   | pengajar pemilik kelas, admin | buat tugas: body `{ title, instructions, dueAt? }`                                          |
| `PATCH /api/classes/:id/assignments/:assignmentId`    | pengajar pemilik kelas, admin | ubah sebagian: `title`, `instructions`, `dueAt` (`null` = hapus tenggat)                    |
| `DELETE /api/classes/:id/assignments/:assignmentId`   | pengajar pemilik kelas, admin | hapus tugas + pengumpulannya, `{ message, data }`                                           |
| `GET /api/assignments/:assignmentId`                  | sesi                          | detail satu tugas (untuk halaman tugas siswa P12)                                           |
| `GET /api/assignments/:assignmentId/submissions`      | pengajar pemilik kelas, admin | daftar pengumpulan tugas, terurut nama peserta                                              |
| `GET /api/assignments/:assignmentId/submissions/me`   | peserta terdaftar             | pengumpulan sendiri, atau `data: null` bila belum                                           |
| `POST /api/assignments/:assignmentId/submissions`     | peserta terdaftar             | kumpulkan jawaban: body `{ answer }`, 409 bila sudah pernah                                 |
| `PATCH /api/assignments/:assignmentId/submissions/me` | peserta terdaftar             | ganti jawaban (aturan revisi)                                                               |

Sebelumnya **tidak ada** `GET /api/assignments/:id` terpisah untuk materi (#44) karena daftar materi satu kelas selalu muat di satu layar; tugas berbeda — halaman tugas siswa (P12) dapat dibuka dari tautan mana pun yang hanya membawa id tugas, jadi tugas punya rute detail sendiri.

### Bentuk respons

Envelope sama dengan modul kelas/materi: `{ "status": "success", "data": ... }` untuk GET/POST/PATCH, dan `{ "message", "data" }` untuk DELETE. Satu tugas:

```json
{
  "status": "success",
  "data": {
    "id": "uuid",
    "classId": "uuid",
    "title": "Latihan persamaan linear",
    "instructions": "Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.",
    "dueAt": "2027-01-03T23:59:00.000Z",
    "createdBy": "uuid atau null",
    "createdAt": "ISO 8601",
    "updatedAt": "ISO 8601"
  }
}
```

`dueAt` `null` untuk tugas tanpa tenggat. `createdBy` `null` bila akun pencatatnya sudah dihapus (`ON DELETE SET NULL`) — tugasnya tetap terbaca. `DELETE` menjawab `{ "message": "Tugas berhasil dihapus", "data": <tugas yang dihapus> }`.

Satu pengumpulan:

```json
{
  "status": "success",
  "data": {
    "id": "uuid",
    "assignmentId": "uuid",
    "studentId": "uuid",
    "studentName": "Ani",
    "studentEmail": "ani@example.test",
    "answer": "Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.",
    "submittedAt": "ISO 8601",
    "updatedAt": "ISO 8601"
  }
}
```

`studentName`/`studentEmail` datang dari JOIN `users`, bukan disalin ke baris pengumpulan — penggantian nama langsung terlihat. **Belum ada** `score`/`feedback` (tiket #46).

`GET .../submissions/me` menjawab `{ "status": "success", "data": null }` bila peserta belum mengumpulkan — **bukan 404**: "belum mengumpulkan" adalah keadaan normal halaman tugas siswa (P12), bukan sumber daya yang hilang, dan 404 memaksa layar membedakan "tugas tidak ada" dari "belum mengumpulkan" lewat kode galat. Hanya peserta terdaftar yang boleh memanggil `me`; pengajar/admin ditolak 403 (mereka tidak mengumpulkan — daftar pengumpulan ada di `GET .../submissions`).

## Aturan

- **Siapa yang boleh membaca tugas: sesi mana pun**, sama seperti `GET /api/classes/:id` dan materi (#44). Kelas yang tidak ada → 404; tugas yang tidak ada → 404.
- **Siapa yang boleh menulis tugas: pengajar pemilik kelas atau admin.** `@Roles('teacher', 'admin')` menolak peserta 403 di guard; layanan lalu memeriksa `classes.teacher_id === actor.id` — pengajar kelas **lain** ditolak 403 `Anda bukan pengajar kelas ini; tugas kelas lain tidak dapat diubah.`, dan kelas tanpa pengajar hanya bisa ditulisi admin. Admin diizinkan karena admin adalah superuser tulis modul lain (`classes`, `materials`, `vouchers`).
- **Mengumpulkan: peserta yang terdaftar di kelas tugas itu** (`class_enrollments`, ADR-0004), bukan sekadar akun berperan `student`. `@Roles('student')` menolak pengajar/admin di guard; layanan memeriksa baris keanggotaan `(class_id, student_id)` — bukan anggota → 403 `Anda belum terdaftar di kelas ini.` Jenjang/tingkat profil yang cocok **tidak** membuat peserta menjadi anggota kelas (ADR-0004). Penelepon tanpa HTTP yang berperan selain `student` ditolak 403 `Hanya peserta yang dapat mengumpulkan tugas.`
- **Satu pengumpulan per peserta per tugas: `POST` kedua dijawab 409.** Unique index `(assignment_id, student_id)` adalah batasannya; layanan memakai `onConflictDoNothing` lalu menjawab 409 `Anda sudah mengumpulkan tugas ini; gunakan ubah jawaban.` Jawaban baru dikirim lewat `PATCH /api/assignments/:assignmentId/submissions/me`, bukan `POST` kedua — halaman tugas siswa (P12) punya satu kotak jawaban yang dibuat dari pengumpulan yang sudah ada.
- **Aturan revisi: jawaban boleh diganti selama tugas belum lewat tenggat.** `PATCH .../submissions/me` memperbarui `answer` pada baris yang sama (`submitted_at` — kapan pertama kali dikumpulkan — tidak berubah; `updated_at` yang bergerak). Setelah tenggat, baik `POST` maupun `PATCH` ditolak 400 `Tenggat tugas sudah lewat.`; pengajar dapat memberi perpanjangan lewat `PATCH` tenggat tugas. Ini mengisi `TODO: Periksa siswa, keanggotaan kelas, tenggat dan aturan revisi` di `submitAssignment` frontend: keanggotaan, tenggat, dan revisi semuanya ditegakkan server, bukan klien.
- **Tenggat yang sudah lewat menolak pengumpulan dengan 400 `Tenggat tugas sudah lewat.`** Tepat pada waktu tenggat belum dianggap lewat (`now > dueAt`). Tugas tanpa tenggat (`due_at` `null`) tidak pernah lewat. Pengumpulan yang **sudah** tercatat tidak dihapus saat tenggat lewat; ia hanya tidak bisa ditambah/diubah lagi.
- **Tenggat harus tanggal-waktu ISO 8601 dengan zona waktu** (`Z` atau `±HH:mm`). Tanggal saja (`2027-01-03`), teks bukan tanggal, dan tanggal yang tidak ada (`2027-02-30T10:00:00Z`) ditolak 400 `Tenggat tugas harus berupa tanggal dan waktu ISO 8601.` — DTO memeriksa bentuknya (`@IsIsoDueAt`) untuk permintaan HTTP, layanan memeriksa lagi (`parseDueAt`) untuk panggilan langsung, karena `new Date` diam-diam menggeser tanggal yang tidak ada ke tanggal lain dan `@IsDateString` menerima tanggal saja.
- **Judul di-trim, 3–255 karakter** (`Judul tugas harus 3–255 karakter.`); **petunjuk di-trim, wajib berisi** (`Petunjuk tugas wajib diisi.`); **jawaban di-trim, 1–10000 karakter** (`Jawaban wajib diisi, maksimal 10000 karakter.`).
- **Kelas tidak ada → 404; tugas tidak ada atau milik kelas lain → 404** `Tugas dengan ID ... tidak ditemukan.` Tugas yang id-nya milik kelas lain dijawab 404, bukan 400: bagi sub-rute kelas ini, tugas itu memang tidak ada (sama seperti materi #44). Id bukan uuid ditolak `ParseUUIDPipe` lebih dulu (400).
- **Menghapus kelas menghapus tugas dan pengumpulannya** (`ON DELETE CASCADE`); **menghapus akun pengajar tidak** (`ON DELETE SET NULL` pada `created_by`); **menghapus akun peserta menghapus pengumpulannya** (`ON DELETE CASCADE`).
- **Mengubah `created_by` atau `student_id` tidak ada**: pencatat dan peserta selalu dari `@CurrentUser()`, bukan field body.
- **Tidak ada `submissionCount` di daftar tugas**: monitoring pengumpulan milik tiket #47; daftar pengumpulan pengajar ada di `GET /api/assignments/:assignmentId/submissions`.

## Contoh

```sh
# Pengajar membuat tugas dengan tenggat
curl -X POST http://localhost:4000/api/classes/$CLASS_ID/assignments \
  -H 'Content-Type: application/json' -b cookies.txt \
  -d '{"title":"Latihan persamaan linear","instructions":"Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.","dueAt":"2027-01-03T23:59:00+07:00"}'

# Tugas tanpa tenggat (dueAt tidak dikirim atau null)
curl -X POST http://localhost:4000/api/classes/$CLASS_ID/assignments \
  -H 'Content-Type: application/json' -b cookies.txt \
  -d '{"title":"Latihan bebas","instructions":"Kerjakan soal 1–5."}'

# Peserta membaca daftar tugas kelasnya dan detail satu tugas
curl http://localhost:4000/api/classes/$CLASS_ID/assignments -b cookies.txt
curl http://localhost:4000/api/assignments/$ASSIGNMENT_ID -b cookies.txt

# Peserta mengumpulkan jawaban teks, lalu melihat pengumpulannya
curl -X POST http://localhost:4000/api/assignments/$ASSIGNMENT_ID/submissions \
  -H 'Content-Type: application/json' -b cookies.txt \
  -d '{"answer":"Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3."}'
curl http://localhost:4000/api/assignments/$ASSIGNMENT_ID/submissions/me -b cookies.txt

# Peserta merevisi jawaban sebelum tenggat
curl -X PATCH http://localhost:4000/api/assignments/$ASSIGNMENT_ID/submissions/me \
  -H 'Content-Type: application/json' -b cookies.txt \
  -d '{"answer":"Cara lain: pindahkan 4 ke ruas kanan lalu bagi dua sehingga x = 3."}'

# Pengajar melihat pengumpulan tugas kelasnya
curl http://localhost:4000/api/assignments/$ASSIGNMENT_ID/submissions -b cookies.txt

# Pengajar memperpanjang tenggat
curl -X PATCH http://localhost:4000/api/classes/$CLASS_ID/assignments/$ASSIGNMENT_ID \
  -H 'Content-Type: application/json' -b cookies.txt \
  -d '{"dueAt":"2027-01-05T23:59:00+07:00"}'
```

## Terkait

Tiket #45 (tugas + pengumpulan), #46 (penilaian tugas — belum di sini), #42 (kelas), #43 + ADR-0004 (keanggotaan peserta, dipakai sebagai syarat mengumpulkan), #44 (materi kelas — template modul), #47 (monitoring pengajar), #29 (spesifikasi induk). Migrasi: ADR-0001 — baseline kini membuat tabel ke-16 `assignments` dan ke-17 `assignment_submissions`, tanpa enum baru.
