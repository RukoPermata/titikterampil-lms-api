# Titik Terampil API (NestJS + Drizzle ORM + PostgreSQL)

Backend REST API untuk Titik Terampil (platform Try Out & CBT Bimbel) menggunakan **NestJS 11 (TypeScript)**, **Drizzle ORM**, dan **PostgreSQL**.

Repositori ini adalah repositori backend. Frontend (Next.js) berada di repositori terpisah: [RukoPermata/titikterampil-lms](https://github.com/RukoPermata/titikterampil-lms).

## Menjalankan Lokal

```sh
cp .env.example .env
npm install
npm run start:dev
```

Server berjalan di `http://localhost:4000/api` (contoh healthcheck: `GET http://localhost:4000/api/health`). Dokumentasi Swagger UI tersedia di `/api/docs` (spesifikasi OpenAPI JSON di `/api/docs-json`).

### Menjalankan dengan Docker Compose

```sh
docker compose up -d
```

Compose menyediakan `api`, `postgres`, dan `cache` (valkey). Untuk deployment gabungan dengan frontend (healthcheck, env produksi), gunakan `compose.yml` di direktori induk workspace. Image `release` menjalankan `drizzle-kit migrate` secara otomatis sebelum server start, jadi deploy ke Dokploy/registry selalu memigrasi database tanpa langkah manual.

## Perintah Penting

```sh
npm run build         # Kompilasi TypeScript ke dist/
npm run lint          # Pemeriksaan ESLint
npm test              # Menjalankan unit test Jest
npm run db:generate   # Generate migrasi SQL dari src/database/schema/
npm run db:migrate    # Jalankan migrasi ke PostgreSQL
npm run db:push       # Sinkronisasi langsung skema ke DB lokal/dev kosong
npm run db:studio     # Buka Drizzle Studio
```

## Variabel Lingkungan

Lihat `.env.example` untuk daftar lengkap:

| Variabel                                                          | Keterangan                      |
| ----------------------------------------------------------------- | ------------------------------- |
| `DATABASE_URL`                                                    | Koneksi PostgreSQL              |
| `PORT`                                                            | Port HTTP server (default 4000) |
| `FRONTEND_URL`                                                    | Origin frontend untuk CORS      |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`   | Pengiriman OTP 2FA via email    |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` | Google OAuth 2.0                |

## Struktur Modul & Pembagian Tim

```text
src/
├── main.ts                  # Bootstrap NestJS (/api prefix, CORS, ValidationPipe)
├── app.module.ts            # Root module & registrasi seluruh modul domain
├── app.controller.ts        # GET /api/health
├── common/
│   └── auth/                # SessionAuthMiddleware, AuthGuard, RolesGuard, @Roles, @CurrentUser
├── database/
│   ├── database.module.ts   # Modul global Drizzle ORM + pg.Pool (DRIZZLE_DB)
│   └── schema/              # Skema tabel PostgreSQL (ekspor lewat schema/index.ts)
└── modules/
    ├── auth/                # Kaisar — Register, Login, Sesi HttpOnly, 2FA OTP Email, Google OAuth, Onboarding & Profil
    ├── users/               # Rayazka & Kaisar — Manajemen pengguna, profil, member
    ├── tryouts/             # Farrel — Paket tryout & subtes
    ├── questions/           # Farrel — Bank soal 5 tipe & impor CSV/Excel
    ├── cbt/                 # Fauzan — Engine CBT, timer server, skor, leaderboard
    ├── payments/            # Fityah — Midtrans Snap, webhook, voucher, transaksi
    ├── grading/             # Hilmy — Penilaian esai manual & member oleh pengajar
    ├── classes/             # Kelas: CRUD admin, penugasan pengajar, keanggotaan peserta (#42, #43)
    ├── materials/           # Materi kelas: teks, tautan dokumen, tautan video — sub-rute /api/classes/:id/materials (#44)
    ├── assignments/         # Tugas kelas, pengumpulan jawaban peserta, dan penilaiannya — sub-rute /api/classes/:id/assignments dan /api/assignments/:id (#45, #46)
    └── results/             # Rekap hasil & monitoring kelas (baca saja) — /api/teacher/classes, /api/classes/:id/results, /api/classes/:id/monitoring (#47)
test-support/
└── mapped-types.cjs         # Shim @nestjs/mapped-types (ESM-only) untuk Jest; lihat package.json moduleNameMapper
```

## Cara Menambah Tabel Baru (Drizzle)

1. Buat berkas skema baru di `src/database/schema/<nama>.schema.ts`.
2. Ekspor berkas tersebut dari `src/database/schema/index.ts`.
3. Inject database di service modul mana pun dengan `@Inject(DRIZZLE_DB) private readonly db: DrizzleDB`.
4. Jalankan `npm run db:generate` lalu `npm run db:migrate`.

## Migrasi Database

Folder `drizzle/` berisi satu migrasi baseline (`drizzle/<timestamp>_baseline/`)
yang membuat seluruh tabel dan tipe enum dari nol. Riwayat migrasi lama sudah
dihapus; lihat `docs/adr/0001-squash-migrations-into-one-baseline.md`.

Database kosong dapat dibangun hanya dari migrasi:

```sh
npm run db:migrate
```

## Standar Kode

1. Setiap fungsi bernama wajib memiliki JSDoc bahasa Indonesia (`@param`, `@returns`).
2. Setiap file diusahakan berada di bawah batas **500 baris kode**.
3. Quality gate sebelum membuat Pull Request ke `dev`:

```sh
npm test && npm run lint && npm run build
```
