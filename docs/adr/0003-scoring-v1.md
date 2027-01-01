# 0003 — Aturan penilaian v1

Date: 2027-01-02

## Konteks

Mesin ujian (`src/modules/cbt/exam.ts`, `result()`) menilai jawaban objektif
dengan nilainya berbobot pada skala 0–100, dan `CbtService.leaderboard`
(`src/modules/cbt/cbt.service.ts`) menampilkan satu nilai final terbaik per
peserta pada satu paket dan jenjang. PRD tidak menjawab pertanyaannya sendiri
tentang nilai parsial untuk `multiple_select` dan penalti jawaban salah (O-10),
dan peringkat seri di papan peringkat belum punya aturan — urutan lamanya
dipecah oleh `studentId` (uuid acak), yang bukan keputusan penilaian, hanya
detail implementasi.

Tanpa aturan yang dicatat, tiga hal tidak bisa diuji dan bisa berubah diam-diam:
apakah `multiple_select` yang memilih sebagian kunci mendapat bobot sebagian,
apakah jawaban salah mengurangi poin, dan siapa yang lebih tinggi ketika dua
peserta bernilai sama.

## Keputusan

Aturan penilaian **versi 1** — yang berlaku sekarang, dipilih sebagai aturan
paling sederhana yang dapat dipertanggungjawabkan:

1. **`multiple_select` all-or-nothing.** Semua kunci dipilih dan tidak ada
   pilihan berlebih → bobot penuh soal; selain itu → 0. Tanpa nilai parsial.
   Menerapkan aturan yang sama ke `multiple_choice` dan `true_false` (satu
   jawaban, cocok persis).
2. **Tanpa penalti (no negative marking).** Jawaban salah dan soal kosong
   bernilai 0 dan tidak mengurangi poin soal lain; nilai akhir minimum 0.
   Nilai akhir = `round(100 × poin didapat / bobot yang dinilai)`; soal esai
   yang belum dinilai menahan nilai akhir (`pending`, `finalScore` null).
3. **Seri papan peringkat dipecah oleh waktu pengumpulan terbaik paling awal.**
   Untuk dua peserta dengan nilai final terbaik (`max(final_score)`) sama,
   peserta yang percobaan bernilai terbaiknya dikumpulkan lebih awal (waktu
   `submitted_at` paling awal di antara percobaan yang bernilai terbaik itu)
   berada di atas. Bila nilainya dan waktunya sama persis, `studentId` menjadi
   pemecah terakhir supaya urutan selalu deterministik. Peringkat adalah urutan
   baris `GET /api/cbt/tryouts/:id/leaderboard`.

Implementasi:

- `result()` di `exam.ts` — aturan 1 dan 2; tidak berubah sejak #36, sekarang
  dicatat di komentar-komentar fungsi itu.
- `CbtService.leaderboard` — memilih `max(final_score)` per `studentId` dan
  `min(submitted_at)` **hanya dari percobaan yang nilainya sama dengan nilai
  terbaik peserta itu** (`bestAt`, lewat subquery berkorelasi
  `final_score = (select max(b.final_score) ...)` pada paket + jenjang yang
  sama), lalu `orderBy(desc(max(final_score)), bestAt, studentId)`. Setelah
  baris kembali, `rankLeaderboard` mengurutkan ulang dengan aturan yang sama
  (nilai menurun, `bestAt` menaik, `studentId` menaik) sebagai jaring pengaman
  terhadap sisa seri yang tidak dijamin database — itulah aturan yang diuji.
  Respons tetap `{ score, isSelf }`; `bestAt` dan `studentId` tidak dikirim ke
  klien. Frontend (`lms-web` `LeaderboardBoard.jsx`) memberi peringkat dari
  indeks baris, jadi urutan baris adalah kontraknya.

## Konsekuensi

- Aturan ini adalah aturan **yang dapat direvisi**: perubahan keputusan
  penilaian (misalnya nilai parsial untuk `multiple_select`, penalti jawaban
  salah, atau seri yang dipecah dengan cara lain) menggantikan ADR ini — ADR
  baru bernomor berikutnya — dan menyesuaikan `result()`/`rankLeaderboard`
  beserta tesnya. Tidak ada data yang dimigrasi karena nilai percobaan lama
  tetap apa adanya; perubahan aturan hanya berlaku untuk penilaian berikutnya
  (submit, settle, `recordEssayScore`).
- `src/modules/cbt/exam.spec.ts` memuat aturan 1 dan 2 per tipe soal: `[0, 2]`
  penuh, `[0]` dan `[0, 1, 2]` nol, jawaban salah tidak mengurangi poin soal
  lain.
- `src/modules/cbt/cbt.service.spec.ts` memuat aturan 3: `rankLeaderboard`
  (nilai menurun, seri → `bestAt` menaik, seri penuh → `studentId`), bentuk
  SQL `leaderboard` (kolom `bestAt` = `min("cbt_attempts"."submitted_at")`,
  subquery nilai terbaik, `orderBy` menurun → `bestAt` → `studentId`) serta
  nilai yang tidak berubah saat percobaan diselesaikan otomatis karena batas
  waktu (settle memakai waktu akhir semula dan menghitung nilai yang sama
  dengan submit).
- Papan peringkat memakai `attempts.level = student.level` sebagai cakupan
  jenjang (dari #36), bukan `tryouts.level`; paket yang pindah jenjang tidak
  mencampur peserta lama dengan peserta baru.
- Seri yang dipecah waktu berarti urutan daftar bisa berubah milik peserta
  yang sama ketika nilai terbaiknya diperbaiki oleh penilaian esai
  (`recordEssayScore`): `submitted_at` tidak berubah, tetapi percobaan yang
  kini bernilai terbaik bisa berbeda, jadi `bestAt` ikut dihitung ulang.

## Terkait

ADR-0002 (representasi kelas). Kosakata tipe soal (#36) adalah `type` `Question`
di `exam.ts`. Tiket ini #38.
