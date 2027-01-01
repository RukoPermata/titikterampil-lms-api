# API percobaan CBT (zva)

Prefix: `/api/cbt`. Jalankan `npm run db:migrate` dari `api/` untuk menambah tabel `cbt_attempts`. Migrasi CBT tidak mengubah tabel akun/paket. Halaman ujian, riwayat dan leaderboard Next.js menggunakan endpoint ini dengan cookie sesi (`credentials: 'include'`). Atur `NEXT_PUBLIC_API_URL` ke alamat NestJS yang dapat dijangkau browser (default `http://localhost:4000`) dan `FRONTEND_URL` ke origin web. Halaman tidak memakai data demo saat permintaan gagal.

| Metode dan path | Hasil |
| --- | --- |
| `GET /status` | Status modul dan ketersediaan sumber paket |
| `POST /tryouts/:id/attempts` | Mulai atau lanjutkan satu percobaan aktif; server memeriksa kuota sebelum membuat percobaan baru |
| `GET /attempts` | Riwayat milik peserta terautentikasi |
| `GET /attempts/:id` | Soal dan jawaban tersimpan, atau hasil dan pembahasan jika sudah selesai |
| `PUT /attempts/:id/answers/:number` | `{ "revision": 0, "value": 1 }`; nomor soal mulai dari 1, indeks opsi mulai dari 0. `null` menghapus jawaban |
| `POST /attempts/:id/next` | `{ "revision": 1 }`; mulai subtes berikutnya setelah subtes manual terkunci |
| `POST /attempts/:id/submit` | `{ "revision": 2 }`; mengulang pengumpulan tidak membuat nilai baru |
| `GET /tryouts/:id/leaderboard` | Satu nilai final terbaik per peserta pada paket dan jenjang pemanggil, seri dipecah waktu pengumpulan terbaik paling awal (ADR-0003); tanpa identitas pribadi |

Setiap mutasi mengembalikan revisi terbaru. Pada `409` baca ulang percobaan; jangan kirim ulang jawaban lama tanpa konfirmasi. Batas waktu dihitung di server, termasuk saat offline. Percobaan kedaluwarsa diselesaikan dari waktu akhir semula saat berikutnya dibaca (termasuk dari riwayat/leaderboard). Pada mode per subtes, perpindahan dini tidak tersedia; pada perpindahan otomatis waktu subtes berikutnya dihitung dari batas sebelumnya. Pada mode paket semua soal terbuka hingga batas paket.

**Batas integrasi:** selain status, route membutuhkan `req.user` dari autentikasi server dengan `id` UUID, `role: 'student'`, dan `level` profil terverifikasi (`401/403` jika tidak tersedia). Untuk memulai ujian baru, modul paket/soal harus menyediakan `CBT_PACKAGE_ACCESS` yang terlihat oleh `CbtModule` (kontrak `LoadAuthorizedExam` di `cbt.service.ts`). Penyedia memeriksa publikasi dan akses, lalu memberikan snapshot soal beserta kunci, aturan timer, bobot, dan kuota (`null` untuk tanpa batas) dalam transaksi. Tanpa penyedia, mulai ujian baru menghasilkan `503`. Tidak ada fallback fixture atau identitas dari browser.

Penyedia `CbtPackageProvider` (`cbt-package.provider.ts`), dipasang di `CbtModule` lewat `useFactory` yang mengikat metode `loadAuthorizedExam` (token-nya bertipe fungsi murni, jadi instance kelas tidak bisa memenuhinya lewat `implements`). Ia membaca paket `published` + jenjang/kelas siswa (ADR-0002 `matchStudentToClass`), menyusun section per subtes terurut `sort_order` lalu soal per subtes lewat `question_subtests`, dan meneruskan tipe soal bank apa adanya ke snapshot. `timer` masih `'package'` dan `maxAttempts` `null` karena belum ada kolomnya. Paket tanpa subtes ditolak `409`, paket yang belum terbit atau tidak ada `404`, dan jenjang/kelas peserta yang tidak cocok `403`; tidak ada lagi `503`. Peserta yang belum onboarding (tanpa baris profil) juga mendapat `403`.

## Gerbang paket berbayar (#39)

Paket berbayar (`isFree` false atau `price` > 0) terkunci sampai transaksinya berstatus `Berhasil`; paket gratis selalu terbuka. Aturannya tinggal di `src/modules/payments/entitlement.ts` (`assertPackageAccess`), dan `CbtPackageProvider.loadAuthorizedExam` memanggilnya setelah cek jenjang/kelas dengan `tx` yang sama — jadi paket berbayar yang belum dikonfirmasi mendapat `403 Paket berbayar belum dibayar. Transaksi untuk paket ini belum dikonfirmasi.` **sebelum** baris `cbt_attempts` dibuat, dan percobaan tidak pernah menjadi bisa dimulai. Konfirmasi manual admin lewat `POST /api/transactions/:id/confirm` mengubah transaksi menjadi `Berhasil` dan paket langsung dapat dimulai; gateway nanti cukup mengubah kolom status yang sama. Detail model transaksi ada di [`../payments/README.md`](../payments/README.md).

## Kosakata tipe soal

Bank soal, mesin ujian (`exam.ts`) dan frontend memakai satu kosakata yang sama — tidak ada lapisan penerjemah di antaranya (#36):

| Tipe | Bentuk snapshot | Dinilai |
| --- | --- | --- |
| `multiple_choice` | `options` + `correctIndex` | satu jawaban, cocok persis |
| `multiple_select` | `options` + `correctIndices` | kecocokan penuh: semua kunci dipilih, tanpa pilihan berlebih |
| `true_false` | `options` (2, bawaan `['Benar', 'Salah']`) + `correctIndex` 0/1 | satu jawaban, cocok persis |
| `essay` | tanpa kunci | manual pengajar lewat `recordEssayScore` |

`short_answer` (isian singkat) ada di mesin ujian lama, tetapi bank soal tidak pernah bisa menuliskannya, jadi tipe itu dibuang: tidak ada soal seperti itu yang bisa masuk ke paket. Soal dengan tipe yang tidak dikenal mesin (mis. ditulis langsung ke DB) dilewati saat paket dibaca; bila subtes jadi tanpa soal, paket ditolak `409 Paket belum siap diujikan.` daripada dinilai salah.

`cbt_attempts.exam` menyimpan snapshot jsonb yang dibaca ulang saat menjawab, mengumpulkan dan menilai. Belum ada data produksi (ADR-0001), jadi belum ada snapshot yang perlu dimigrasi; snapshot yang terlanjur dibuat dengan nama tipe lama (`single_choice`, `short_answer`) tidak dikenali lagi oleh `validateExam`/`result` dan attempt-nya harus dimulai ulang, bukan diterjemahkan — menerjemahkannya di jalur baca sama dengan menghidupkan lagi adapter yang dihapus.

Soal objektif memakai kecocokan penuh, nilai berbobot skala 0–100. Nilai sementara tidak masuk leaderboard. Modul penilaian dapat memanggil `CbtService.recordEssayScore` setelah mengotorisasi pengajar; CBT menghitung ulang nilai final. Tidak ada endpoint siswa untuk menetapkan nilai. Aturan penilaian v1 yang berlaku sekarang dicatat di [ADR-0003](../../../docs/adr/0003-scoring-v1.md) (#38):

- **`multiple_select` all-or-nothing** — semua kunci dipilih tanpa pilihan berlebih baru dapat bobot penuh; kurang atau lebih satu pilihan pun bernilai 0, tanpa nilai parsial.
- **Tanpa penalti** — jawaban salah dan soal kosong bernilai 0 dan tidak mengurangi poin soal lain; nilai minimum 0.
- **Seri papan peringkat** — nilai terbaik sama dipecah oleh waktu pengumpulan percobaan bernilai terbaik yang paling awal; bila waktu itu juga sama, oleh `studentId` supaya urutan selalu deterministik. Klien memberi peringkat mengikuti urutan baris `GET /tryouts/:id/leaderboard` (bentuk baris tetap `score` dan `isSelf`).

Aturan ini sengaja sederhana dan dapat direvisi: PRD tidak memutuskan nilai parsial dan penalti (O-10), jadi v1 memilih aturan paling mudah dipertanggungjawabkan. Perubahan aturan menggantikan ADR-0003 dan menyesuaikan `result()`/`rankLeaderboard` beserta tesnya.

## Antrean penilaian esai

Mengumpulkan percobaan (`POST /attempts/:id/submit`) sekaligus menulis jawaban esai yang terisi ke `essay_submissions`, dalam transaksi yang sama dengan pembaruan percobaan: bila salah satu gagal, percobaan tidak tersimpan sebagai selesai. Percobaan yang diselesaikan otomatis karena batas waktu habis — baik saat dibaca ulang, mulai percobaan, dari riwayat, maupun dari leaderboard — juga menulis barisnya, dengan waktu pengumpulan sama dengan waktu akhir semula. Esai yang tidak dijawab tidak menghasilkan baris karena tidak ada bahan untuk dinilai — percobaan itu langsung berstatus `final` tanpa menunggu pengajar, dan jawaban kosongnya tidak bisa dinilai belakangan. Mengulang pengumpulan tidak menambah baris kedua; keunikan baris bertumpu pada kunci baris percobaan (`SELECT ... FOR UPDATE`) saat submit/settle, belum pada indeks unik di tabel.

Baris itu yang dibaca `GET /grading` (modul penilaian): `questionId` berisi nomor soal 1-based pada snapshot, `attemptId` id percobaan, `packageName` judul paket, `essayPrompt` dan `essayAnswer` dari snapshot dan jawaban peserta, `maxScore` bobot soal esai, status awal `Perlu Dinilai`. Pengajar memberi nilai lewat modul itu, lalu `recordEssayScore` menetapkan poinnya ke percobaan dan nilai final dihitung ulang.

Bentuk jawaban yang diterima `PUT /attempts/:id/answers/:number` menurut tipe soal: `multiple_choice` dan `true_false` satu indeks opsi (`1`), `multiple_select` array indeks (`[0, 2]`, urutan diabaikan, duplikat ditolak), `essay` teks hingga 20.000 karakter. Jawaban yang tidak sesuai tipe dijawab `400 Jawaban tidak sesuai tipe soal.`; teks kosong dan array kosong menghapus jawaban sama seperti `null`.
