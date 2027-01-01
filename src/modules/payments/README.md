# API transaksi & voucher (`payments`)

Prefix: `/api/payments`, `/api/vouchers`, `/api/transactions`. Modul ini memegang batas pembayaran tahap 5 (#39): transaksi paket berbayar, konfirmasi manual admin, dan gerbang hak akses paket berbayar di jalur mulai ujian CBT. **Belum ada gateway pembayaran** (tanpa Midtrans Snap, tanpa webhook) — struktur data dan gerbangnya disusun supaya gateway dapat dipasang kelak tanpa membentuk ulang tabel maupun memindahkan gerbangnya.

## Transaksi

Satu baris `transactions` mencatat satu pembelian satu paket berbayar oleh satu peserta:

| Kolom | Isi |
| --- | --- |
| `id` | uuid |
| `student_id` | peserta pembeli (FK `users`, wajib) |
| `tryout_id` | paket yang dibeli (FK `tryouts`, wajib) |
| `amount` | nominal rupiah bulat, beku saat transaksi dibuat (dari `tryouts.price` di server) |
| `payment_method` | nama metode bayar pilihan peserta, mis. `GoPay / QRIS` (opsional) |
| `status` | `Menunggu` → `Berhasil` / `Gagal` / `Kedaluwarsa` (enum `transaction_status`, kosakata sama dengan mock frontend) |
| `confirmed_at`, `confirmed_by` | jejak konfirmasi manual admin (FK `users`, `ON DELETE SET NULL`) |
| `provider`, `external_id` | **seam gateway**: kosong selama konfirmasi manual; gateway nanti mengisi nama penyedia dan id transaksinya sendiri |
| `note` | catatan admin (alasan penolakan, nomor referensi transfer) |
| `created_at`, `updated_at` | waktu |

| Metode dan path | Akses | Hasil |
| --- | --- | --- |
| `GET /api/transactions` | admin / sesi | admin: seluruh transaksi, filter `q`, `status`, `studentId`, `tryoutId` (sama dengan `transactionsQuery` frontend); peserta: hanya transaksinya sendiri |
| `GET /api/transactions/:id` | admin | detail satu transaksi (`uuid`) |
| `POST /api/transactions` | sesi | peserta membeli paket berbayar untuk dirinya; admin boleh menyebut `studentId`; body `{ tryoutId, paymentMethod? }` |
| `POST /api/transactions/:id/confirm` | admin | **konfirmasi manual**: `Menunggu` → `Berhasil` (mengisi `confirmedAt`/`confirmedBy`) |
| `PATCH /api/transactions/:id` | admin | ubah `status`/`note`; menetapkan `Berhasil` memakai jalur `confirm` yang sama |

Bentuk respons mengikuti record mock frontend supaya layar transaksi admin dan checkout dapat memakainya tanpa penerjemah: `studentName` dan `packageTitle` dari JOIN (bukan disalin ke baris), `amount`, `paymentMethod`, `status`, `date` (waktu pembuatan, ISO 8601), ditambah `studentId`, `tryoutId`, `confirmedAt`, `confirmedBy`, `provider`, `externalId`, `note`, `createdAt`, `updatedAt`.

Aturan `POST /api/transactions`:

- Paket harus ada dan `published` (draf/arsip dijawab 404, sama seperti penyedia paket CBT).
- Paket gratis (`isFree` true, `price` 0) ditolak 400 — tidak memerlukan transaksi karena gerbang membukanya langsung.
- Nominal diambil dari `tryouts.price` di server, bukan dari body.
- Sudah punya transaksi `Berhasil` untuk paket itu → 409 (`Paket ini sudah dimiliki peserta.`). Sudah punya transaksi `Menunggu` → transaksi yang sama dikembalikan (checkout yang diulang tidak menumpuk pending). Transaksi `Gagal`/`Kedaluwarsa` boleh diganti transaksi baru.
- Peserta yang menyebut `studentId` lain ditolak 403.
- Cek "sudah punya transaksi" dan INSERT berjalan di satu transaksi di bawah kunci advisory per (peserta, paket) — pola yang sama dengan `CbtService.start` — jadi dua checkout bersamaan tidak menumpuk baris `Menunggu`.

Aturan `POST /api/transactions/:id/confirm`:

- Idempoten: transaksi yang sudah `Berhasil` dikembalikan apa adanya tanpa menimpa `confirmedAt`/`confirmedBy`.
- Transaksi `Gagal`/`Kedaluwarsa` tidak dapat dikonfirmasi (409) — peserta membuat transaksi baru.
- Transaksi yang sudah `Berhasil` tidak diturunkan lagi ke status lain lewat `PATCH` (409): paket yang sudah dibayar tidak dicabut. UPDATE-nya bersyarat status yang dibaca (kalau baris berubah di antara baca dan tulis, jawabannya 409).

## Gerbang hak akses paket berbayar

`entitlement.ts` adalah satu-satunya tempat aturan ini tinggal:

- Paket **gratis** (`isFree` true dan `price` 0) selalu terbuka.
- Paket **berbayar** (`isFree` false **atau** `price` > 0) terkunci sampai ada transaksi `Berhasil` milik peserta itu untuk paket itu. `Menunggu`, `Gagal`, `Kedaluwarsa` tidak membuka apa pun.
- Tidak ada transaksi `Berhasil` → `403 Paket berbayar belum dibayar. Transaksi untuk paket ini belum dikonfirmasi.`

Gerbang dipanggil `CbtPackageProvider.loadAuthorizedExam` (lihat `../cbt/README.md`), yaitu titik integrasi `CbtService.start` untuk `POST /api/cbt/tryouts/:id/attempts`, dan berjalan di `tx` yang sama dengan pembuatan percobaan: paket berbayar yang belum dikonfirmasi tidak pernah menghasilkan baris `cbt_attempts` baru.

**Seam gateway.** Gateway nanti cukup mengubah transaksi menjadi `Berhasil` (dengan mengisi `provider` + `externalId` sebagai pengganti `confirmedBy`); gerbangnya membaca kunci `status = 'Berhasil'` yang sama, jadi tidak ada penyusunan ulang data. Konfirmasi manual admin sekarang adalah jalur pembayaran satu-satunya.

## Voucher

Voucher (`vouchers` table, `/api/vouchers`, admin untuk manajemen) sudah ada sejak sebelum tahap 5: CRUD oleh admin di `vouchers.controller.ts` / `vouchers.service.ts`. Kolomnya `code` (unik, disimpan huruf kapital), `title`, `quota`, `used_count`, `valid_until` (`YYYY-MM-DD`), `applicable_packages` (`['all']` atau daftar id paket) dan `status` (`Aktif`, `Habis`, `Nonaktif`). Voucher **tidak** menyimpan nilai diskon — ia token kuota, bukan potongan harga.

| Metode dan path | Akses | Hasil |
| --- | --- | --- |
| `POST /api/vouchers/redeem` | sesi (peserta / admin) | tukar satu kode: body `{ code }`, 200 `{ message, data: voucher }` |

Aturan `POST /api/vouchers/redeem` (#40):

- Kode dinormalkan (trim + huruf kapital) sebelum dicari, sama seperti `create` menyimpannya.
- Kode tidak dikenal → 404 (`Kode voucher "X" tidak ditemukan.`).
- Voucher `Nonaktif` → 409 (`Voucher "X" saat ini tidak aktif.`).
- `valid_until` sebelum hari ini (UTC) → 409 (`Masa berlaku voucher "X" telah kedaluwarsa (tanggal).`). Voucher yang berakhir hari ini masih sah sepanjang hari itu (perbandingan `<`, jadi batas `valid_until` inklusif).
- Voucher `Habis` atau `used_count >= quota` → 409 (`Kuota voucher "X" sudah habis.`).
- **Kuota dipotong atomik**: satu UPDATE bersyarat `used_count = used_count + 1 ... WHERE used_count < quota AND status = 'Aktif'`, tanpa baca-lalu-tulis. Bila dua penukaran bersamaan memperebutkan sisa kuota terakhir, yang kalah mendapat nol baris dan dijawab 409 — kuota tidak pernah terpakai melebihi `quota`.
- UPDATE yang sama menandai voucher `Habis` begitu `used_count` mencapai `quota`, jadi daftar admin langsung menampilkan statusnya.
- `applicable_packages` tidak diperiksa saat penukaran: endpoint tidak menerima konteks paket (`{ code }` saja), jadi daftar paket masih dipakai admin sebagai penyaring, bukan gerbang.
- Belum ada tautan voucher ke peserta maupun ke transaksi dan belum ada efek harga: penukaran hanya memotong kuota. Diskon checkout menunggu keputusan produk (voucher belum punya kolom nilai diskon), jadi `POST /api/transactions` masih memakai nominal penuh `tryouts.price`.
