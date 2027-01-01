# API kelas (`classes`)

Prefix: `/api/classes`. Modul ini memegang kelas (#42): satu kelompok belajar dengan nama, jenjang, tingkat kelas, dan (opsional) satu pengajar pemilik. Halaman admin kelas memakai endpoint ini untuk membaca dan menulis kelas, dan modul kelas pengajar (#47) akan membaca daftarnya dengan filter `teacherId`. Sejak #43 modul ini juga memegang **keanggotaan peserta** — relasi eksplisit kelas ↔ peserta lewat tabel `class_enrollments`, bukan disimpulkan dari jenjang/tingkat (ADR-0004).

## Tabel `classes`

| Kolom | Isi |
| --- | --- |
| `id` | uuid |
| `title` | nama kelas, `varchar(255)`, wajib (3–255 karakter setelah spasi berlebih dibuang) |
| `level` | jenjang pendidikan: `SD`, `SMP`, `SMA`, `Umum` (enum `education_level`, sama dengan `student_profiles.level`) |
| `grade` | tingkat kelas baku: `4`..`12`, `Gap Year`, `Umum` (enum `grade`, sama dengan `student_profiles.grade`) |
| `teacher_id` | pengajar pemilik (FK `users`, `ON DELETE SET NULL`); `null` = belum ditugaskan |
| `created_at`, `updated_at` | waktu |

Kelas **tidak** mendefinisikan enum baru: jenjang dan tingkatnya memakai enum yang sama dengan profil peserta (ADR-0002), jadi "12" pada kelas dan "12" pada siswa adalah nilai yang sama persis. Pasangan jenjang-kelas dijaga `isGradeForLevel` — kelas SD tidak bisa berkelas 12 — dan kelas tanpa pengajar tetap sah. Indeks pada `level` dan `teacher_id` melayani filter daftar.

## Endpoint

| Metode dan path | Akses | Hasil |
| --- | --- | --- |
| `GET /api/classes/status` | sesi | status modul |
| `GET /api/classes` | sesi | daftar kelas, terurut judul; filter `level`, `grade`, `teacherId`, `q` (cari judul) |
| `GET /api/classes/:id` | sesi | detail satu kelas (`uuid`) |
| `POST /api/classes` | admin | buat kelas: body `{ title, level, grade, teacherId? }` |
| `PATCH /api/classes/:id` | admin | ubah sebagian: `title`, `level`, `grade`, `teacherId` (`null` melepas pengajar) |
| `DELETE /api/classes/:id` | admin | hapus kelas, `{ message, data }` |
| `GET /api/classes/:id/students` | sesi | peserta terdaftar di kelas, terurut nama (#43) |
| `POST /api/classes/:id/students` | admin | daftarkan peserta: body `{ studentIds: [uuid, ...] }`, `{ message, added, skipped, data }` (#43) |
| `DELETE /api/classes/:id/students/:studentId` | admin | lepas satu peserta dari kelas, `{ message, data }` (#43) |

Menugaskan pengajar **cukup lewat `PATCH /api/classes/:id` dengan `teacherId`** — tidak ada endpoint terpisah untuk penugasan karena "edit kelas" sudah mencakupnya. `teacherId: null` melepas pengajar, `teacherId` yang tidak dikirim membiarkan penugasan tersimpan apa adanya.

## Tabel `class_enrollments` (#43)

Keanggotaan peserta adalah baris eksplisit, bukan hasil perbandingan jenjang/tingkat (ADR-0004).

| Kolom | Isi |
| --- | --- |
| `id` | uuid |
| `class_id` | FK `classes`, `ON DELETE CASCADE` |
| `student_id` | FK `users`, `ON DELETE CASCADE` |
| `enrolled_by` | admin yang mendaftarkan (FK `users`, `ON DELETE SET NULL`); jejak audit, bukan aturan akses |
| `enrolled_at` | waktu (timestamptz, default `now()`) |

Indeks: **unique index `class_enrollments_class_student_unique` pada `(class_id, student_id)`** — satu peserta menjadi anggota satu kelas paling banyak sekali (batasan unik tiket #43) — dan `class_enrollments_student_id` pada `student_id` untuk "kelas milik seorang peserta" (#44) dan "kelas yang saya ajar" (#47).

## Keanggotaan peserta (#43)

`GET /api/classes/:id/students` → `{ "status": "success", "data": [ ...peserta ] }`, satu peserta:

```json
{
  "studentId": "uuid",
  "fullname": "Ani",
  "email": "ani@example.test",
  "level": "SMA",
  "grade": "12",
  "levelMismatch": false,
  "enrolledAt": "ISO 8601"
}
```

`level`/`grade` adalah jenjang-kelas **profil** peserta saat ini (LEFT JOIN `student_profiles`; `null` bila profil belum dibuat — peserta tanpa profil tetap anggota kelas). `levelMismatch` = `true` bila profil peserta tidak cocok dengan jenjang-kelas kelas ini; peserta tanpa profil (`level` null) **bukan** mismatch (`false`) — jenjangnya hanya belum diketahui. Kolom itu hanya **penanda** untuk layar admin; keanggotaan tetap berasal dari baris `class_enrollments`.

`POST /api/classes/:id/students` menerima `{ "studentIds": ["uuid", ...] }` (daftar — aksi frontend `assignClassMembers(classId, studentIds, ...)` memilih beberapa sekaligus) dan menjawab:

```json
{
  "status": "success",
  "message": "Peserta berhasil didaftarkan",
  "added": ["uuid yang baru didaftarkan"],
  "skipped": ["uuid yang sudah terdaftar"],
  "data": [ ...peserta kelas setelah pendaftaran, bentuk sama dengan GET ... ]
}
```

`DELETE /api/classes/:id/students/:studentId` menjawab `{ "message": "Peserta berhasil dilepas dari kelas", "data": { "classId", "studentId", "enrolledAt" } }`.

### Aturan keanggotaan

- **Keanggotaan hanya dari `class_enrollments`.** Peserta yang jenjang/tingkat profilnya cocok dengan kelas **tidak** otomatis anggotanya; peserta yang tidak cocok **boleh** jadi anggota bila admin mendaftarkannya. Mengubah profil peserta tidak mengubah keanggotaan (ADR-0004).
- **Pendaftaran idempoten.** `ON CONFLICT DO NOTHING` pada indeks unik `(class_id, student_id)`: mendaftarkan peserta yang sudah terdaftar **tidak 409** — ia masuk `skipped`, yang baru masuk `added`. Id berulang dalam satu array dihitung sekali.
- **Jenjang/tingkat yang tidak cocok tidak menolak pendaftaran.** Admin boleh mendaftarkan peserta ke kelas mana pun; ketidakcocokan hanya dilaporkan lewat `levelMismatch` di daftar peserta, bukan 400.
- **Semua id diperiksa sebelum satu baris pun ditulis** (tidak ada pendaftaran sebagian), berurutan: id bukan uuid, bukan string, atau array kosong → 400 `ID peserta tidak valid.` / `Pilih minimal satu peserta.`; kelas tidak ada → 404 (dibaca lebih dulu supaya admin tahu kelasnya sendiri yang salah); akun tidak ada → 404 `Peserta tidak ditemukan.`; akun ada tetapi bukan `student` (pengajar/admin) → 400 `Akun yang dipilih bukan peserta.`
- **Melepas peserta yang bukan anggota kelas ini → 404** `Peserta tidak terdaftar di kelas ini.`; kelas yang tidak ada → 404.
- **Hanya admin yang mendaftarkan/melepas peserta**; membaca daftar peserta terbuka untuk sesi mana pun (sama dengan aturan baca kelas). Pengajar mengelola kelasnya sendiri belum termasuk #43.
- **Menghapus kelas atau akun peserta melepas keanggotaannya** (`ON DELETE CASCADE`).

## Bentuk respons

Semua endpoint memakai envelope yang sama dengan `grading`: `{ "status": "success", "data": ... }`. Satu kelas berbentuk:

```json
{
  "status": "success",
  "data": {
    "id": "uuid",
    "title": "Matematika Persiapan Kelas 12",
    "level": "SMA",
    "grade": "12",
    "teacherId": "uuid atau null",
    "teacherName": "nama pengajar atau null",
    "createdAt": "ISO 8601",
    "updatedAt": "ISO 8601"
  }
}
```

`teacherName` datang dari LEFT JOIN `users`, bukan disalin ke baris — penggantian nama pengguna langsung terlihat di daftar. Kelas tanpa pengajar tetap muncul di daftar (`teacherId` dan `teacherName` `null`). `DELETE` mengembalikan `{ "message": "Kelas berhasil dihapus", "data": <kelas yang dihapus> }`, mengikuti `tryouts` dan `vouchers`.

Daftar (`GET /api/classes`) mengembalikan `{ "status": "success", "data": [ ...kelas ] }` dengan urutan judul menaik. Field-nya sama persis dengan satu kelas di atas.

## Aturan

- **Jenjang dan kelas harus cocok.** `grade` wajib termasuk `level`-nya (`isGradeForLevel`): `SD + 12`, `SMP + Gap Year`, `Umum + 4` ditolak 400 `Pilihan kelas tidak sesuai dengan jenjang.` DTO memeriksa nilai yang dikirim bersama; saat `PATCH` hanya salah satunya dikirim, layanan memeriksa pasangan **efektif** (nilai DTO ?? nilai baris tersimpan), jadi `PATCH { "grade": "12" }` pada kelas SD tetap ditolak (pola `UpdateTryoutDto`, ADR-0002).
- **Nilai jenjang/kelas memakai kosakata baku.** `level` harus salah satu dari `SD`, `SMP`, `SMA`, `Umum` (400 `Jenjang pendidikan harus salah satu dari SD, SMP, SMA, atau Umum.`); `grade` angka dari klien (`12`) dinormalkan jadi teks `'12'` lewat `@ToGradeText` sebelum diperiksa, dan teks di luar `GRADES` (mis. `Kelas 12`, `13`) ditolak 400 `Tingkat kelas tidak dikenal.`
- **Pengajar harus akun berperan `teacher`.** `teacherId` divalidasi DTO sebagai uuid (400); layanan lalu mencari akunnya: tidak ada → 404 `Pengajar tidak ditemukan.`, ada tapi peserta/admin → 400 `Akun yang dipilih bukan pengajar.` Peserta dan admin tidak bisa ditugaskan sebagai pengajar kelas hanya karena id-nya ada.
- **Filter daftar tidak dikenal ditolak 400.** `level`/`grade` di luar kosakata dijawab 400 dengan pesan yang sama seperti DTO (nilai `level`/`grade` dari query sudah dinormalkan `@ToGradeText` untuk `grade`). Pasangan filter yang saling tidak cocok (`level=SMA&grade=4`) menghasilkan daftar kosong — hasil filter kosong bukan masukan yang salah.
- **Hapus kelas tidak menghapus pengajarnya.** `teacher_id` hanya FK dengan `ON DELETE SET NULL`: menghapus akun pengajar mengosongkan kolomnya di kelas, kelasnya tetap ada sampai admin menugaskan pengganti.
- **Keanggotaan peserta ada di #43** — lihat bagian "Keanggotaan peserta" di atas dan ADR-0004. Modul ini tidak pernah menyimpulkan anggota kelas dari jenjang/tingkat.
