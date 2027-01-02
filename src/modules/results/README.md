# API rekap hasil & monitoring kelas (`results`)

Modul ini menjawab tiket #47 — _"Teacher results and student monitoring view"_: **pengajar melihat hasil siswa per kelas dari data nyata**, **tampilan monitoring menunjukkan siswa yang belum mengumpulkan**, dan **pengajar melihat kelas yang diajar**. Modulnya **baca saja**: tidak ada tabel, kolom, atau endpoint tulis.

Berkas: `src/modules/results/` — `ResultsService`, `TeacherClassesController` (prefix `/api/teacher`), `ClassResultsController` (prefix `/api/classes`), dan `ResultsModule` (mengimpor `ClassesModule`).

Tidak ada tabel baru. Seluruh angka dibaca dari tabel yang sudah ada:

| Sumber                       | Dipakai untuk                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------- |
| `classes` (+ `users`)        | kelas yang diajar (`classes.teacher_id`) dan identitas kelas di rekap             |
| `class_enrollments`          | **daftar peserta kelas** — lewat `ClassesService.listStudents` (ADR-0004)         |
| `assignments`                | tugas kelas, terurut `dueAt` (tanpa tenggat paling akhir) lalu `createdAt`        |
| `assignment_submissions`     | status pengumpulan & nilai tiap (tugas, peserta); `score IS NULL` = belum dinilai |
| `cbt_attempts`               | `submittedAttempts` & `bestScore` tryout peserta (`submittedAt IS NOT NULL`)      |
| `users` / `student_profiles` | nama, email, jenjang-kelas peserta (dari `listStudents`)                          |

Keanggotaan peserta **hanya** dari `class_enrollments` (ADR-0004): peserta yang jenjang/tingkat profilnya sama dengan kelas tetapi tidak pernah didaftarkan tidak ikut di rekap. Batch `Tryout` (`tryouts`) tidak dibaca: hasil tryout = percobaan CBT.

## Endpoint

| Metode dan path                   | Akses                         | Hasil                                                                        |
| --------------------------------- | ----------------------------- | ---------------------------------------------------------------------------- |
| `GET /api/teacher/classes`        | pengajar, admin               | kelas yang diajar: pengajar → `teacherId` = id sesi; admin → semua kelas     |
| `GET /api/classes/:id/results`    | pengajar pemilik kelas, admin | rekap hasil tiap peserta: status tiap tugas, nilai, rata-rata, tryout        |
| `GET /api/classes/:id/monitoring` | pengajar pemilik kelas, admin | per tugas: peserta yang belum mengumpulkan; per peserta: tugas yang terlewat |

Bentuk respons: envelope `{ status: 'success', data }` seperti modul lain. `:id` bukan uuid → 400 (`ParseUUIDPipe`); kelas tidak ada → 404 `Kelas dengan ID … tidak ditemukan.`; peserta atau pengajar kelas lain → 403.

**Mengapa `GET /api/teacher/classes` dan bukan `GET /api/classes?teacherId=`.** `GET /api/classes` sudah bisa disaring `teacherId`, tetapi halaman pengajar tidak boleh bergantung pada id yang diketik sendiri: rute ini menjawab dari **sesi** (pengajar → kelasnya sendiri; admin → semua). Peserta ditolak 403 di guard `@Roles('teacher', 'admin')`.

**Admin menerima semua kelas** dari `/api/teacher/classes` (sama dengan `GET /api/classes`; admin mengelola kelas mana pun). Respons tidak membedakan "kelas yang saya ajar" dari "semua kelas" — tiap `ClassView` membawa `teacherId`/`teacherName`, jadi klien yang ingin menyaring "kelas milik saya" cukup membandingkan `teacherId` dengan id sesi. Untuk pengajar (`role: 'teacher'`) daftar ini sudah dipersempit ke `classes.teacher_id = id sesi` di server.

**Mengapa tidak ada `GET /api/assignments/:id/submissions` di sini.** Daftar pengumpulan per tugas (#45/#46) sudah ada di `src/modules/assignments`; `/api/classes/:id/results` & `/api/classes/:id/monitoring` adalah tampilan **per kelas** yang menggabungkan tugas, peserta, dan pengumpulan sehingga layar P17 cukup memanggil satu rute per kelas.

## Status pengumpulan satu peserta untuk satu tugas

| `status`             | Arti                                                                               |
| -------------------- | ---------------------------------------------------------------------------------- |
| `belum_mengumpulkan` | tidak ada baris `assignment_submissions` untuk (tugas, peserta)                    |
| `belum_dinilai`      | ada pengumpulan, `score` masih `null` (termasuk yang dikosongkan oleh revisi, #46) |
| `dinilai`            | `score` terisi — **0 sah** dan tetap `dinilai`                                     |

## Bentuk respons `GET /api/classes/:id/results`

```json
{
  "status": "success",
  "data": {
    "class": {
      "id": "uuid",
      "title": "Matematika Persiapan Kelas 12",
      "level": "SMA",
      "grade": "12",
      "teacherId": "uuid",
      "teacherName": "Bu Dewi",
      "createdAt": "ISO",
      "updatedAt": "ISO"
    },
    "assignments": [
      {
        "assignmentId": "uuid",
        "title": "Latihan persamaan linear",
        "dueAt": "ISO atau null",
        "submittedCount": 2,
        "gradedCount": 2,
        "averageScore": 40
      }
    ],
    "summary": {
      "studentCount": 2,
      "assignmentCount": 2,
      "submittedCount": 3,
      "gradedCount": 2,
      "averageScore": 40
    },
    "students": [
      {
        "studentId": "uuid",
        "fullname": "Ani",
        "email": "ani@example.test",
        "level": "SMA",
        "grade": "12",
        "levelMismatch": false,
        "enrolledAt": "ISO",
        "assignments": [
          {
            "assignmentId": "uuid",
            "title": "Latihan persamaan linear",
            "dueAt": "ISO",
            "submitted": true,
            "submittedAt": "ISO",
            "score": 80,
            "gradedAt": "ISO",
            "status": "dinilai"
          }
        ],
        "submittedCount": 2,
        "gradedCount": 1,
        "averageScore": 80,
        "tryouts": { "submittedAttempts": 2, "bestScore": 88 }
      }
    ]
  }
}
```

- **`averageScore`** = rata-rata nilai tugas yang **sudah dinilai** (`score` tak null), dibulatkan 1 desimal; `null` bila belum ada yang dinilai — **bukan 0**. Nilai 0 ikut dirata-ratakan (0 sah).
- **`tryouts.submittedAttempts`** = jumlah baris `cbt_attempts` peserta itu dengan `submitted_at IS NOT NULL` (percobaan berjalan tidak dihitung); **`bestScore`** = `max(final_score)` dari baris yang sudah dikumpulkan, `null` bila tidak ada. `cbt_attempts.student_id` tidak punya FK, jadi dibaca per `student_id` tanpa JOIN. Angka tryout ini **lintas seluruh tryout** peserta (tidak ada relasi kelas ↔ tryout di skema), jadi `bestScore` bisa berasal dari tryout yang tidak terkait kelas ini — tampilkan sebagai "hasil tryout peserta", bukan "nilai tryout kelas".
- **`assignments` per peserta** memuat satu entri per tugas kelas itu, terurut seperti daftar tugas (#45). Kelas tanpa tugas → `assignments: []`, `averageScore: null`.
- **`status` dan `gradedCount` dikunci dari `score`, bukan `gradedAt`.** Di skema #46 `score` dan `graded_at` selalu diisi/kosongkan bersama (penilaian mengisi keduanya; revisi jawaban mengosongkan keduanya), jadi `score IS NULL` ⇔ belum dinilai. Bila kelak ada baris `graded_at` terisi tanpa `score`, baris itu dilaporkan `belum_dinilai` — `score` adalah penanda nilai yang sesungguhnya.
- **`summary`**: `submittedCount` = jumlah baris pengumpulan tugas kelas itu, `gradedCount` = yang `score`-nya terisi, `averageScore` = rata-rata seluruh nilai terisi.

## Bentuk respons `GET /api/classes/:id/monitoring`

```json
{
  "status": "success",
  "data": {
    "class": {
      "id": "uuid",
      "title": "Matematika Persiapan Kelas 12",
      "level": "SMA",
      "grade": "12",
      "teacherId": "uuid",
      "teacherName": "Bu Dewi",
      "createdAt": "ISO",
      "updatedAt": "ISO"
    },
    "assignments": [
      {
        "assignmentId": "uuid",
        "title": "Latihan fungsi kuadrat",
        "dueAt": null,
        "submittedCount": 1,
        "notSubmitted": [
          {
            "studentId": "uuid",
            "fullname": "Budi",
            "email": "budi@example.test"
          }
        ]
      }
    ],
    "students": [
      {
        "studentId": "uuid",
        "fullname": "Ani",
        "email": "ani@example.test",
        "missingAssignmentIds": [],
        "fullySubmitted": true
      }
    ]
  }
}
```

- **`assignments[].notSubmitted`** = peserta terdaftar saat ini yang belum punya baris pengumpulan untuk tugas itu, terurut nama (urutan `listStudents`). Peserta yang terdaftar setelah tugas dibuat pun terhitung belum mengumpulkan — keanggotaan saat ini, bukan keanggotaan saat tugas dibuat.
- **`students[].missingAssignmentIds`** = id tugas yang belum dikumpulkan peserta itu; **`fullySubmitted`** = tidak ada yang terlewat (`missingAssignmentIds` kosong; kelas tanpa tugas → `true` untuk semua peserta).
- **`submittedCount`** = `jumlah peserta − notSubmitted.length`.

## Aturan akses

- **`GET /api/teacher/classes`**: pengajar → `ClassesService.findAll({ teacherId: id sesi })` (kelas tanpa pengajar atau kelas pengajar lain tidak ikut); admin → `findAll({})` (semua). Peran lain 403 `Hanya pengajar yang dapat melihat daftar kelasnya.` (guard `@Roles('teacher', 'admin')` sudah menolak peserta lebih dulu).
- **`GET /api/classes/:id/results`** & **`GET /api/classes/:id/monitoring`**: pengajar **pemilik** `classes.teacher_id` atau admin — kelas dibaca lebih dulu (`ClassesService.findOne`, 404 bila tidak ada), baru kepemilikan diperiksa (403 `Anda bukan pengajar kelas ini; hasil dan monitoring kelas lain tidak dapat dilihat.`). Peserta ditolak 403 di guard.

## Curl walkthrough

```bash
# Pengajar: kelas yang diajar (dari cookie sesi)
curl -s -b "tt_session=$TEACHER_TOKEN" localhost:3000/api/teacher/classes

# Admin: semua kelas
curl -s -b "tt_session=$ADMIN_TOKEN" localhost:3000/api/teacher/classes

# Rekap hasil satu kelas (pengajar pemilik atau admin)
curl -s -b "tt_session=$TEACHER_TOKEN" localhost:3000/api/classes/$CLASS_ID/results

# Siapa yang belum mengumpulkan tugas apa
curl -s -b "tt_session=$TEACHER_TOKEN" localhost:3000/api/classes/$CLASS_ID/monitoring
```

Data yang dipakai: daftarkan peserta ke kelas lewat `POST /api/classes/:id/students` (#43), buat tugas lewat `POST /api/classes/:id/assignments` (#45), kumpulkan lewat `POST /api/assignments/:id/submissions` (#45), nilai lewat `PATCH /api/assignments/:id/submissions/:submissionId/grade` (#46).

## Batas modul

- Tidak menulis tabel apa pun; tidak ada `POST`/`PATCH`/`DELETE`.
- Tidak menyentuh `src/modules/grading/` atau `essay_submissions` (#46): penilaian esai tryout tetap di sana.
- Tidak ada `submissionCount` per tugas di `GET /api/classes/:id/assignments` (#45) — hitungan pengumpulan per tugas ada di `assignments[].submittedCount` rekap hasil ini.
