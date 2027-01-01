import { BadRequestException } from '@nestjs/common';

/**
 * Aturan murni tugas & pengumpulan kelas (#45): pesan galat berbahasa
 * Indonesia dan penormaan masukan. Berkas ini tidak menyentuh database supaya
 * bisa diuji tanpa Postgres dan dipakai bersama DTO + layanan — DTO memeriksa
 * bentuknya untuk permintaan HTTP, layanan memeriksanya lagi untuk pemanggilan
 * langsung (pola `material-rules.ts`, #44).
 */

/** Pesan galat judul tugas, sama panjangnya dengan judul kelas (#42) dan materi (#44). */
export const ASSIGNMENT_TITLE_MESSAGE = 'Judul tugas harus 3–255 karakter.';

/** Pesan galat petunjuk tugas yang kosong. */
export const ASSIGNMENT_INSTRUCTIONS_MESSAGE = 'Petunjuk tugas wajib diisi.';

/**
 * Pesan galat tenggat yang bukan tanggal ISO 8601. Aksinya (`saveAssignment`
 * di frontend) menyebut "tenggat ISO", jadi formatnya diperiksa di sini dan
 * bukan diserahkan ke Postgres (yang akan menjawab 500 untuk teks bukan tanggal).
 */
export const ASSIGNMENT_DUE_AT_MESSAGE =
  'Tenggat tugas harus berupa tanggal dan waktu ISO 8601.';

/** Batas atas jawaban pengumpulan (karakter) — jawaban teks satu halaman. */
export const MAX_ANSWER_LENGTH = 10000;

/** Batas atas petunjuk tugas (karakter), sama dengan `@Length(1, 5000)` di DTO. */
export const MAX_INSTRUCTIONS_LENGTH = 5000;

/** Pesan galat jawaban pengumpulan yang kosong atau terlalu panjang. */
export const ANSWER_MESSAGE = `Jawaban wajib diisi, maksimal ${MAX_ANSWER_LENGTH} karakter.`;

/**
 * Pesan galat pengumpulan setelah tenggat tugas lewat. Aturan sengaja ketat:
 * pengajar boleh memindahkan tenggat lewat PATCH bila perlu memberi perpanjangan
 * (lihat README modul), bukan peserta yang boleh mengumpulkan terlambat.
 */
export const PAST_DUE_MESSAGE = 'Tenggat tugas sudah lewat.';

/** Nilai terendah tugas (#46): 0 sah — peserta bisa menjawab seluruhnya salah. */
export const MIN_GRADE_SCORE = 0;

/** Nilai tertinggi tugas (#46) — skala 0–100, sama dengan nilai tryout. */
export const MAX_GRADE_SCORE = 100;

/**
 * Pesan galat nilai tugas. Rentang 0–100 inklusif dan bilangan bulat — sama
 * dengan aksi frontend `gradeSubmission(submissionId, score, feedback)`
 * (*"Nilai tugas pada rentang 0 sampai 100"*, *"nilai nol sah"*) dan
 * `max_score` esai tryout (`100`).
 */
export const GRADE_SCORE_MESSAGE = 'Nilai tugas harus bilangan bulat 0–100.';

/** Batas atas umpan balik pengajar (karakter), sama dengan `GradeEssayDto` (`@MaxLength(2000)`). */
export const MAX_FEEDBACK_LENGTH = 2000;

/**
 * Pesan galat umpan balik yang bukan teks atau terlalu panjang. Kuncinya wajib
 * ada di body (boleh string kosong untuk "tanpa komentar") — mengikuti
 * `gradeSubmission` frontend yang menolak `feedback` bukan string.
 */
export const FEEDBACK_MESSAGE = `Umpan balik harus berupa teks, maksimal ${MAX_FEEDBACK_LENGTH} karakter.`;

/** Pesan galat bila penyaring `graded` pada daftar pengumpulan bukan `true`/`false`. */
export const GRADED_FILTER_MESSAGE =
  'Filter graded harus berupa true atau false.';

/** Pesan galat bila peserta sudah mengumpulkan tugas ini (satu pengumpulan per tugas). */
export const ALREADY_SUBMITTED_MESSAGE =
  'Anda sudah mengumpulkan tugas ini; gunakan ubah jawaban.';

/**
 * Pola tanggal-waktu ISO 8601 yang diterima sebagai tenggat: `YYYY-MM-DDTHH:mm`
 * dengan zona waktu wajib (`Z` atau `±HH:mm`) — bentuk yang dihasilkan
 * `Date.prototype.toISOString()` dan yang dikirim klien dari input tanggal.
 * Huruf `z` kecil juga diterima (RFC 3339 / ISO 8601 membolehkannya). Detik dan
 * pecahan detik opsional.
 *
 * Tanggal saja (`2027-02-01`) ditolak: tenggat tanpa jam ambigu (jam berapa
 * berakhirnya?), dan `new Date('2027-02-01')` diurai sebagai tengah malam UTC
 * yang membingungkan pengajar di WIB.
 */
const ISO_DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/i;

/**
 * Mengurai tenggat tugas dari teks ISO 8601.
 * @param value Nilai mentah dari klien (`dueAt`).
 * @returns `Date` tenggat, atau `null` bila teks bukan tanggal-waktu ISO 8601
 *   yang sah (termasuk tanggal yang tidak ada seperti `2027-02-30`).
 */
export function parseDueAt(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const teks = value.trim();
  if (!ISO_DATETIME_PATTERN.test(teks)) return null;

  const tanggal = new Date(teks);
  if (Number.isNaN(tanggal.getTime())) return null;

  // `2027-02-30T10:00:00Z` lolos pola dan `new Date` menggesernya diam-diam ke
  // 2 Maret; tanggal yang tertulis di teks harus sama dengan yang diurai supaya
  // tanggal yang tidak ada ditolak.
  //
  // Teks tanggal-waktu ISO selalu `YYYY-MM-DDTHH:mm[[:ss[.sss]]][zona]`, jadi
  // bagian tanggalnya ada di posisi tetap (0–9) dan tidak ikut bergeser oleh
  // offset zona waktu seperti `Date` yang diurai. Membandingkan komponen `Date`
  // (lokal atau UTC) akan salah di salah satu sisi: klien mengirim waktu WIB
  // (`2027-01-04T06:59+07:00` = `2027-01-03T23:59Z`), dan komponen lokal
  // bergantung pada zona mesin server.
  const tanggalBenar = new Date(`${teks.slice(0, 10)}T00:00:00Z`);
  if (
    Number.isNaN(tanggalBenar.getTime()) ||
    tanggalBenar.toISOString().slice(0, 10) !== teks.slice(0, 10)
  ) {
    return null;
  }
  return tanggal;
}

/**
 * Menormalkan dan memeriksa judul tugas (di-trim, 3–255 karakter).
 * @param title Judul mentah.
 * @returns Judul yang sudah di-trim.
 * @throws BadRequestException 400 bila terlalu pendek/panjang atau bukan teks.
 */
export function resolveAssignmentTitle(title: unknown): string {
  const teks = typeof title === 'string' ? title.trim() : '';
  if (teks.length < 3 || teks.length > 255) {
    throw new BadRequestException(ASSIGNMENT_TITLE_MESSAGE);
  }
  return teks;
}

/**
 * Menormalkan dan memeriksa petunjuk tugas (di-trim, wajib berisi).
 * @param instructions Petunjuk mentah.
 * @returns Petunjuk yang sudah di-trim.
 * @throws BadRequestException 400 bila kosong atau bukan teks.
 */
export function resolveInstructions(instructions: unknown): string {
  const teks = typeof instructions === 'string' ? instructions.trim() : '';
  // 1–5000, sama dengan `@Length(1, 5000)` di DTO: pemanggil tanpa HTTP pun
  // mendapat batas yang sama, bukan hanya judul dan jawaban.
  if (teks.length < 1 || teks.length > MAX_INSTRUCTIONS_LENGTH) {
    throw new BadRequestException(ASSIGNMENT_INSTRUCTIONS_MESSAGE);
  }
  return teks;
}

/**
 * Menormalkan dan memeriksa jawaban pengumpulan (di-trim, 1–10000 karakter).
 * Aturan kosong mengikuti aksi frontend `submitAssignment`: *"Validasi
 * identitas tugas dan jawaban tidak kosong"*.
 * @param answer Jawaban mentah peserta.
 * @returns Jawaban yang sudah di-trim.
 * @throws BadRequestException 400 bila kosong atau melebihi 10000 karakter.
 */
export function resolveAnswer(answer: unknown): string {
  const teks = typeof answer === 'string' ? answer.trim() : '';
  if (teks.length < 1 || teks.length > MAX_ANSWER_LENGTH) {
    throw new BadRequestException(ANSWER_MESSAGE);
  }
  return teks;
}

/**
 * Memeriksa apakah pengumpulan sudah lewat tenggat.
 *
 * Tenggat `null` berarti tugas tanpa tenggat → tidak pernah lewat. Tepat pada
 * waktu tenggat (ms sama) belum dianggap lewat: `now > dueAt`, bukan `>=`,
 * supaya jam server yang bergeser sesaat tidak menolak pengumpulan yang dikirim
 * di batas waktu.
 *
 * @param dueAt Tenggat tugas (atau `null`).
 * @param now Waktu sekarang (disuntikkan supaya bisa diuji tanpa jam dinding).
 * @returns `true` bila pengumpulan harus ditolak.
 */
export function isPastDue(dueAt: Date | null, now: Date): boolean {
  if (!dueAt) return false;
  return now.getTime() > dueAt.getTime();
}

/**
 * Menormalkan dan memeriksa nilai tugas (#46): bilangan bulat 0–100 inklusif.
 *
 * **Nol sah** — peserta bisa menjawab seluruhnya salah, dan `gradeSubmission`
 * frontend menyebutnya eksplisit (*"nilai nol sah"*). Karena itu `undefined`/
 * `null` (tidak dikirim) ditolak: "tidak memberi nilai" bukan nilai 0, dan
 * penilaian atas pengumpulan harus memutuskan angkanya. Pecahan (`87.5`) dan
 * teks angka (`"87"`) juga ditolak — nilai tryout dan esai tryout bilangan
 * bulat, dan klien mengirim `score` sebagai number.
 *
 * @param score Nilai mentah dari body (`score`).
 * @returns Nilai yang sudah diperiksa (bilangan bulat 0–100).
 * @throws BadRequestException 400 `Nilai tugas harus bilangan bulat 0–100.`
 */
export function resolveGradeScore(score: unknown): number {
  if (
    typeof score !== 'number' ||
    !Number.isInteger(score) ||
    score < MIN_GRADE_SCORE ||
    score > MAX_GRADE_SCORE
  ) {
    throw new BadRequestException(GRADE_SCORE_MESSAGE);
  }
  return score;
}

/**
 * Menormalkan dan memeriksa umpan balik pengajar (#46): teks, di-trim,
 * **boleh kosong** (menilai tanpa komentar itu sah), maksimal 2000 karakter.
 *
 * Kuncinya wajib ada di body — `feedback: ""` atau `feedback: " "` berarti
 * "dinilai tanpa komentar" dan tersimpan `null`. Yang ditolak hanya `feedback`
 * yang **tidak dikirim sama sekali** (`undefined`) atau bukan teks: aksi
 * frontend `gradeSubmission` menolak `typeof feedback !== 'string'`, jadi
 * penilaian tanpa kunci `feedback` bukan bentuk yang dikirim klien.
 *
 * @param feedback Nilai mentah dari body (`feedback`).
 * @returns Teks umpan balik yang sudah di-trim, atau `null` bila kosong.
 * @throws BadRequestException 400 `Umpan balik harus berupa teks, maksimal 2000 karakter.`
 */
export function resolveFeedback(feedback: unknown): string | null {
  if (typeof feedback !== 'string') {
    throw new BadRequestException(FEEDBACK_MESSAGE);
  }
  const teks = feedback.trim();
  if (teks.length > MAX_FEEDBACK_LENGTH) {
    throw new BadRequestException(FEEDBACK_MESSAGE);
  }
  return teks.length > 0 ? teks : null;
}

/**
 * Mengurai penyaring `graded` pada daftar pengumpulan (#46): `true` = hanya
 * yang sudah dinilai, `false` = hanya yang belum (`score IS NULL`), tidak
 * dikirim/`undefined` = semuanya.
 *
 * Nilai lain (`"ya"`, `"1"`, `""`) ditolak 400, bukan dianggap "semua": filter
 * yang salah ketik akan menjawab daftar yang tampak benar tetapi bukan yang
 * diminta — antrean "belum dinilai" yang diam-diam berisi yang sudah dinilai.
 *
 * @param graded Nilai mentah query (`graded`).
 * @returns `true`, `false`, atau `null` (tanpa penyaring).
 * @throws BadRequestException 400 `Filter graded harus berupa true atau false.`
 */
export function parseGradedFilter(graded: unknown): boolean | null {
  if (graded === undefined || graded === null) return null;
  if (graded === true || graded === 'true') return true;
  if (graded === false || graded === 'false') return false;
  throw new BadRequestException(GRADED_FILTER_MESSAGE);
}
