# API materi kelas (`materials`)

Prefix: `/api/classes/:id/materials`. Modul ini memegang **materi kelas** (#44): pengajar mempublikasikan materi — teks, tautan dokumen, atau tautan video — ke kelas yang dia ajar, dan peserta membaca daftarnya setelah membuka kelas. Hanya tautan: tidak ada hosting berkas atau pipa unggahan (spesifikasi induk #29: *"URLs only"*).

Modulnya berdiri sendiri (`src/modules/materials/`) tetapi controller-nya berprefix `classes`, karena materi selalu milik satu kelas: rute bersarang membuat id kelas wajib ada di setiap panggilan, dan layar peserta (#44) maupun layar pengajar (#47) sudah membuka kelasnya lebih dulu. `ClassesModule` (#42/#43) tidak ikut membesar.

## Tabel `class_materials`

| Kolom | Isi |
| --- | --- |
| `id` | uuid |
| `class_id` | FK `classes`, `ON DELETE CASCADE` — menghapus kelas menghapus materinya |
| `title` | judul materi, `varchar(255)`, wajib (3–255 karakter setelah spasi berlebih dibuang) |
| `type` | jenis: enum `material_type` → `text`, `document`, `video` |
| `content` | isi teks (`text`), wajib untuk `text`, opsional sebagai pengantar untuk `document`/`video`; `null` bila kosong |
| `url` | tautan luar, wajib untuk `document`/`video` (http/https), selalu `null` untuk `text` |
| `position` | urutan tampil, `integer NOT NULL DEFAULT 0` — makin kecil makin dulu |
| `created_by` | pengajar yang mempublikasikan (FK `users`, `ON DELETE SET NULL`); jejak audit, **bukan** aturan akses |
| `created_at`, `updated_at` | waktu |

Indeks `class_materials_class_position` pada `(class_id, position)` melayani "materi satu kelas, terurut" — kelas kolom pertama, urutan kolom kedua.

### Kosakata jenis materi

enum `material_type` = **`text` | `document` | `video`**, huruf kecil berbahasa Inggris, sama seperti enum `user_role` (`student|teacher|admin`) dan bukan seperti `transaction_status` (kalimat tampilan Indonesia `Menunggu|Berhasil|...`). Alasannya: nilai ini **kode jenis** yang dipakai cabang logika (mana yang wajib — `content` atau `url`) dan aksi frontend `saveMaterial({ type, content, url })`, bukan label yang tampil di layar. Layar yang menerjemahkannya menjadi "teks", "dokumen", "tautan video". Kosakatanya mengikuti aturan yang sudah ditulis frontend (`src/features/learning/actions.js`: *"Validasi tipe teks/dokumen/video, isi dan URL http/https"*) dan deskripsi halaman P11 (`src/config/pages.js`: *"pembaca teks, dokumen dan tautan video eksternal"*), jadi tidak ada penerjemah jenis di antara keduanya.

### Jenis ↔ isi: dijaga layanan, bukan CHECK constraint

Aturan pasangannya: `text` wajib `content` (dan `url` dikosongkan); `document`/`video` wajib `url` http/https, `content` opsional. Aturan ini **tidak** ada sebagai `CHECK` di basis data karena repo ini tidak memakai `check()` Drizzle di tabel mana pun, dan pesan galatnya harus berbahasa Indonesia (`Isi materi teks wajib diisi.`, `Tautan materi harus berupa alamat http atau https.`) yang tidak bisa dibawa CHECK tanpa mengubah komentar galat Postgres menjadi kontrak API. Satu tempat aturannya: `resolveMaterialContent` di `material-rules.ts` (berkas aturan murni tanpa database — pesan galat, kosakata jenis, `isMaterialType`, `normalizeMaterialUrl`), dipakai `create` **dan** `update` (yang menghitung nilai efektif), dan dipanggil juga tanpa lewat HTTP.

## Endpoint

| Metode dan path | Akses | Hasil |
| --- | --- | --- |
| `GET /api/classes/:id/materials` | sesi | daftar materi kelas, terurut `position` lalu `createdAt` |
| `POST /api/classes/:id/materials` | pengajar pemilik kelas, admin | publikasikan materi: body `{ title, type, content?, url?, position? }` |
| `PATCH /api/classes/:id/materials/:materialId` | pengajar pemilik kelas, admin | ubah sebagian: `title`, `type`, `content`, `url`, `position` |
| `DELETE /api/classes/:id/materials/:materialId` | pengajar pemilik kelas, admin | hapus materi, `{ message, data }` |

Tidak ada `GET .../materials/:materialId` terpisah: daftar materi satu kelas selalu muat di satu layar (teks, tautan dokumen, tautan video), persis seperti yang dibaca halaman kelas peserta (`getClassMaterials(classId)`).

### Bentuk respons

Envelope sama dengan modul kelas: `{ "status": "success", "data": ... }` untuk GET/POST/PATCH, dan `{ "message", "data" }` untuk DELETE. Satu materi:

```json
{
  "status": "success",
  "data": {
    "id": "uuid",
    "classId": "uuid",
    "title": "Ringkasan Limit Fungsi",
    "type": "text",
    "content": "Limit adalah nilai yang didekati fungsi.",
    "url": null,
    "position": 0,
    "createdBy": "uuid atau null",
    "createdAt": "ISO 8601",
    "updatedAt": "ISO 8601"
  }
}
```

`content` dan `url` saling melengkapi menurut `type`: materi `text` selalu `url: null`; materi `document`/`video` selalu punya `url` dan boleh `content: null`. `createdBy` `null` bila akun pencatatnya sudah dihapus (`ON DELETE SET NULL`) — materinya tetap terbaca. `DELETE` menjawab `{ "message": "Materi berhasil dihapus", "data": <materi yang dihapus> }`.

## Aturan

- **Siapa yang boleh membaca: sesi mana pun, sama seperti `GET /api/classes/:id`.** Peserta, pengajar, dan admin semuanya boleh membaca materi kelas mana pun; kelas yang tidak ada → 404. Batasan per keanggotaan (`class_enrollments`, ADR-0004) sengaja **tidak** dipasang di sini karena "kelas yang saya ikuti" (#44, endpoint daftar kelas peserta) belum ada untuk peserta — langkah demo tiket (*"publikasikan materi ke kelas, lalu lihat di tampilan kelas peserta"*) akan gagal bila peserta harus sudah terdaftar lebih dulu, dan layar pengajar (#47) juga membaca materi kelas yang dia ajar dengan aturan baca kelas biasa. Keanggotaan tetap batas keanggotaan kelas (daftar kelas peserta, pengumpulan tugas); ia bukan batas baca materi di rilis ini. **Tindak lanjut**: batasi baca materi ke peserta terdaftar + pengajar pemilik + admin begitu ada `GET /api/classes/mine` untuk peserta (tiket sendiri, dirujuk dari tiket #44).
- **Siapa yang boleh menulis: pengajar pemilik kelas atau admin.** `@Roles('teacher', 'admin')` menolak peserta 403 di guard; layanan lalu memeriksa `classes.teacher_id === actor.id` — pengajar kelas **lain** ditolak 403 `Anda bukan pengajar kelas ini; materi kelas lain tidak dapat diubah.`, dan kelas tanpa pengajar hanya bisa ditulisi admin. Admin diizinkan karena admin adalah superuser tulis modul lain (`classes`, `tryouts`, `vouchers`) dan layar admin perlu bisa memperbaiki materi; penyaring kepemilikan berlaku untuk peran `teacher` saja.
- **Urutan: `position` bilangan bulat ≥ 0, diturunkan layanan saat membuat.** Tanpa `position` dari klien, materi baru mendapat `max(position) + 1` (kelas kosong → `0`) sehingga selalu tampil paling akhir tanpa menggeser yang lain. Klien boleh mengirim `position` eksplisit (mis. `0` untuk menyisipkan di atas), dan `PATCH { position }` memindahkan satu materi. Tidak ada endpoint reorder (`PUT .../order`) terpisah: menata urutan adalah bagian dari "edit materi", dan daftar materi satu kelas cukup pendek untuk menata satu per satu. Daftar diurutkan `position` lalu `createdAt` lalu `id` — dua materi ber-`position` sama tidak pernah bertukar tempat antar-panggilan.
- **Jenis ↔ isi diperiksa terhadap nilai efektif saat PATCH** (nilai DTO bila dikirim, nilai baris tersimpan bila tidak), pola yang sama dengan `PATCH /api/classes/:id` untuk pasangan jenjang-kelas (ADR-0002): `PATCH { "type": "video" }` pada materi `text` ditolak 400 walau `url` tidak ikut dikirim; `PATCH { "type": "text" }` pada materi `video` ditolak 400 `Isi materi teks wajib diisi.` kecuali `content` ikut dikirim. `PATCH { "title": ... }` saja tidak memaksa klien mengirim ulang `content`/`url` — karena itu `UpdateMaterialDto` tidak menyalin aturan wajib dari `CreateMaterialDto`.
- **Tautan harus http/https.** Diperiksa `normalizeMaterialUrl` (`material-rules.ts`) dengan `new URL()` lalu memeriksa protokolnya; `javascript:`, `data:`, `ftp:`, alamat relatif (`//evil.test/x`, `docs.google.com/x`), dan teks bukan URL ditolak 400 `Tautan materi harus berupa alamat http atau https.` — tautan materi dibuka langsung di peramban peserta, jadi hanya http/https yang aman. Tautan di-trim sebelum disimpan.
- **Judul di-trim, 3–255 karakter**, sama panjangnya dengan judul kelas (#42): `"  Ringkasan  "` tersimpan `"Ringkasan"`, judul yang hanya spasi ditolak 400 `Judul materi harus 3–255 karakter.`
- **`position` di luar bilangan bulat ≥ 0 ditolak 400** `Urutan materi harus berupa bilangan bulat 0 atau lebih.` — negatif, pecahan (`1.5`), dan `NaN`; DTO memeriksa bentuknya untuk permintaan HTTP, layanan memeriksanya lagi untuk pemanggilan langsung.
- **Kelas tidak ada → 404; materi tidak ada atau milik kelas lain → 404** `Materi dengan ID ... tidak ditemukan.` Materi yang id-nya milik kelas lain dijawab 404, bukan 400: bagi sub-rute kelas ini, materi itu memang tidak ada — sama seperti `DELETE /api/classes/:id/students/:studentId` untuk keanggotaan yang tidak ada (#43). Id bukan uuid ditolak `ParseUUIDPipe` lebih dulu (400).
- **Menghapus kelas menghapus materinya** (`ON DELETE CASCADE`); **menghapus akun pengajar tidak** (`ON DELETE SET NULL` pada `created_by`).
- **Mengubah `created_by` tidak ada**: pencatat adalah id sesi yang membuat (`@CurrentUser()`), bukan field body; admin yang membuat materi tercatat sebagai pembuatnya.

## Contoh

```sh
# Pengajar membuat materi teks untuk kelasnya
curl -X POST http://localhost:4000/api/classes/$CLASS_ID/materials \
  -H 'Content-Type: application/json' -b cookies.txt \
  -d '{"title":"Ringkasan Limit Fungsi","type":"text","content":"Limit adalah nilai yang didekati fungsi."}'

# Tautan dokumen (content opsional sebagai pengantar)
curl -X POST http://localhost:4000/api/classes/$CLASS_ID/materials \
  -H 'Content-Type: application/json' -b cookies.txt \
  -d '{"title":"Modul Limit (PDF)","type":"document","url":"https://docs.google.com/document/d/abc"}'

# Tautan video, ditaruh paling atas
curl -X POST http://localhost:4000/api/classes/$CLASS_ID/materials \
  -H 'Content-Type: application/json' -b cookies.txt \
  -d '{"title":"Video Limit","type":"video","url":"https://www.youtube.com/watch?v=abc","position":0}'

# Peserta membaca daftar materi kelasnya
curl http://localhost:4000/api/classes/$CLASS_ID/materials -b cookies.txt

# Memindahkan urutan lewat PATCH
curl -X PATCH http://localhost:4000/api/classes/$CLASS_ID/materials/$MATERIAL_ID \
  -H 'Content-Type: application/json' -b cookies.txt -d '{"position":3}'
```

## Terkait

Tiket #44 (materi), #42 (kelas), #43 + ADR-0004 (keanggotaan peserta), #47 (kelas pengajar), #29 (spesifikasi induk). Migrasi: ADR-0001 — baseline kini membuat tabel ke-15 `class_materials` dan enum ke-7 `material_type`.
