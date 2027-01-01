# API kelas (`classes`)

Prefix: `/api/classes`. Modul ini memegang kelas (#42): satu kelompok belajar dengan nama, jenjang, tingkat kelas, dan (opsional) satu pengajar pemilik. Halaman admin kelas memakai endpoint ini untuk membaca dan menulis kelas, dan modul kelas pengajar (#47) akan membaca daftarnya dengan filter `teacherId`. Belum ada keanggotaan peserta di sini — model pendaftaran (#43) yang menyimpan relasi eksplisit kelas ↔ peserta; kelas tidak menyimpulkan anggotanya dari jenjang/tingkat.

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

Menugaskan pengajar **cukup lewat `PATCH /api/classes/:id` dengan `teacherId`** — tidak ada endpoint terpisah untuk penugasan karena "edit kelas" sudah mencakupnya. `teacherId: null` melepas pengajar, `teacherId` yang tidak dikirim membiarkan penugasan tersimpan apa adanya.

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
- **Keanggotaan peserta menyusul di #43.** Modul ini belum tahu soal peserta di dalam kelas; tidak ada endpoint `members` di sini. Pendaftaran peserta yang eksplisit (bukan disimpulkan dari jenjang/tingkat) adalah tiket #43.
