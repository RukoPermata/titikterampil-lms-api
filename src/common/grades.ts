/**
 * Kosakata jenjang pendidikan dan tingkat kelas — satu-satunya sumber nilai sah
 * untuk jenjang peserta maupun kelas (lihat ADR-0002 "Grade representation").
 *
 * Modul yang mencocokkan siswa ke kelas (misal paket tryout atau kelas di masa
 * depan) wajib membandingkan nilai dari `GRADES`, bukan menerima teks bebas.
 * Dengan begitu pencocokan selalu "like with like": "12" pada profil peserta
 * adalah nilai yang sama dengan "12" pada kelas.
 */

import { Transform } from 'class-transformer';
import { registerDecorator, type ValidationOptions } from 'class-validator';

/** Jenjang pendidikan. Harus sama dengan tipe enum PostgreSQL `education_level`. */
export const EDUCATION_LEVELS = ['SD', 'SMP', 'SMA', 'Umum'] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];

/** Tingkat kelas yang sah, dalam satu penulisan baku. */
export const GRADES = [
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  '11',
  '12',
  'Gap Year',
  'Umum',
] as const;
export type Grade = (typeof GRADES)[number];

/** Daftar tingkat kelas yang sah pada tiap jenjang. */
export const GRADES_BY_LEVEL: Record<EducationLevel, readonly Grade[]> = {
  SD: ['4', '5', '6'],
  SMP: ['7', '8', '9'],
  SMA: ['10', '11', '12', 'Gap Year'],
  Umum: ['Umum'],
};

/**
 * Jenjang untuk setiap tingkat kelas yang sah — kebalikan `GRADES_BY_LEVEL`.
 * Pemakainya nanti modul kelas (#42), yang menyimpan jenjang pada kelas dan
 * perlu menjawab "kelas ini jenjangnya apa?"; di tiket ini peta ini dikunci
 * kesahihannya oleh `grades.spec.ts` saja.
 */
export const LEVEL_BY_GRADE: Record<Grade, EducationLevel> = {
  '4': 'SD',
  '5': 'SD',
  '6': 'SD',
  '7': 'SMP',
  '8': 'SMP',
  '9': 'SMP',
  '10': 'SMA',
  '11': 'SMA',
  '12': 'SMA',
  'Gap Year': 'SMA',
  Umum: 'Umum',
};

/** Seluruh kelas yang sah untuk satu jenjang. */
export function gradesForLevel(level: EducationLevel): readonly Grade[] {
  return GRADES_BY_LEVEL[level] ?? [];
}

/**
 * Memeriksa apakah sebuah nilai adalah tingkat kelas yang sah.
 * @param value Nilai apa pun yang akan diperiksa.
 */
export function isGrade(value: unknown): value is Grade {
  return (
    typeof value === 'string' && (GRADES as readonly string[]).includes(value)
  );
}

/**
 * Memeriksa apakah sebuah jenjang pendidikan sah.
 * @param value Nilai apa pun yang akan diperiksa.
 */
export function isEducationLevel(value: unknown): value is EducationLevel {
  return (
    typeof value === 'string' &&
    (EDUCATION_LEVELS as readonly string[]).includes(value)
  );
}

/**
 * Memeriksa apakah sepasang jenjang dan kelas saling cocok: `grade` harus nilai
 * baku yang sah dan harus termasuk jenjang `level`. Dipakai dekorator
 * `IsGradeForLevel` dan layanan yang memvalidasi ulang pasangan efektif hasil
 * PATCH (`tryouts.service.ts`).
 * @param level Jenjang pendidikan; nilai tidak sah tidak cocok.
 * @param grade Nilai kelas mentah; nilai tidak sah tidak cocok.
 */
export function isGradeForLevel(level: unknown, grade: unknown): boolean {
  return (
    isEducationLevel(level) &&
    isGrade(grade) &&
    GRADES_BY_LEVEL[level].includes(grade)
  );
}

/**
 * Mengubah nilai kelas apa pun bentuknya menjadi nilai baku di `GRADES`, atau
 * `null` bila tidak ada padanan. Inilah migrasi nilai lama: teks bebas yang
 * dulu diterima `student_profiles.grade` dipetakan ke representasi baku.
 *
 * Bentuk yang dikenali — dan hanya ini (ADR-0002):
 * - Angka, baik teks maupun `number` (misal 12), dengan spasi berlebih
 *   dibuang: `" 12 "` → `'12'`.
 * - Angka berawalan "Kelas" dalam huruf besar/kecil apa pun: `"Kelas 12"`,
 *   `"kelas  9"` → `'12'`, `'9'`.
 * - "Gap Year" dan "Umum" dengan variasi huruf besar/kecil, spasi, dan tanda
 *   hubung: `"gap-year"`, `"GAP YEAR"`, `"umum"`.
 *
 * Bentuk lain — termasuk angka Romawi ("xii", "Kelas IV") — tidak dikenali dan
 * mengembalikan `null`; nilai itu ditolak, bukan ditebak.
 * @param value Nilai lama yang akan dinormalkan.
 * @returns Nilai baku, atau `null` bila nilai tidak dikenali.
 */
export function normalizeGrade(value: unknown): Grade | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;

  const squashed = String(value)
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^kelas\s+/i, '');
  if (!squashed) return null;

  const lowered = squashed.toLowerCase().replace(/[\s_-]+/g, ' ');
  if (lowered === 'gap year') return 'Gap Year';
  if (lowered === 'umum') return 'Umum';

  return isGrade(squashed) ? squashed : null;
}

/**
 * Memetakan nilai kelas ke nilai baku yang sah untuk jenjangnya, misalnya
 * `toGrade('SMA', 'Kelas 12')` menjadi `'12'`.
 * @param level Jenjang pendidikan.
 * @param grade Nilai kelas dalam bentuk apa pun yang dikenali.
 * @returns Nilai baku di `GRADES`, atau `null` bila tidak sah untuk jenjang itu.
 */
export function toGrade(level: EducationLevel, grade: unknown): Grade | null {
  const normalized = normalizeGrade(grade);
  if (!normalized) return null;
  return isGradeForLevel(level, normalized) ? normalized : null;
}

/**
 * Mencocokkan jenjang-kelas seorang siswa dengan jenjang-kelas sebuah kelas.
 * Kedua sisi dibaca lewat representasi yang sama (`toGrade`), sehingga "12"
 * pada profil siswa dan "12" pada kelas selalu dianggap sama walau dikirim
 * dengan penulisan berbeda ("Kelas 12", "gap-year"). Nilai yang tidak sah di
 * salah satu sisi berarti tidak cocok — termasuk nilai lama di luar kosakata
 * (misal `tryouts.grade` sebelum #42), yang ditolak alih-alih dicocokkan asal.
 *
 * Modul kelas (#42) memanggil ini dengan `studentProfilesTable.level` /
 * `studentProfilesTable.grade` di satu sisi dan jenjang-kelas kelas di sisi lain.
 * @param studentLevel Jenjang siswa.
 * @param studentGrade Kelas siswa.
 * @param classLevel Jenjang kelas.
 * @param classGrade Kelas yang ditawarkan.
 */
export function matchStudentToClass(
  studentLevel: unknown,
  studentGrade: unknown,
  classLevel: unknown,
  classGrade: unknown,
): boolean {
  if (!isEducationLevel(studentLevel) || !isEducationLevel(classLevel)) {
    return false;
  }
  if (studentLevel !== classLevel) return false;
  const student = toGrade(studentLevel, studentGrade);
  const offered = toGrade(classLevel, classGrade);
  return Boolean(student) && student === offered;
}

/** Pesan galat baku saat nilai kelas tidak ada di `GRADES`. */
export const GRADE_MESSAGE = 'Tingkat kelas tidak dikenal.';

/** Pesan galat baku saat jenjang tidak dikenal. */
export const LEVEL_MESSAGE =
  'Jenjang pendidikan harus salah satu dari SD, SMP, SMA, atau Umum.';

/** Pesan galat baku saat kelas tidak termasuk jenjang pada objek yang sama. */
export const GRADE_LEVEL_MESSAGE = 'Pilihan kelas tidak sesuai dengan jenjang.';

/**
 * Mengubah nilai dari klien menjadi teks agar diperiksa terhadap kosakata:
 * angka `12` menjadi `'12'`, `null` menjadi `''` sehingga `@IsIn(GRADES)`
 * menolaknya, sedangkan `undefined` dibiarkan `undefined` — field yang tidak
 * dikirim (atau dikirim `undefined`) tetap dianggap tidak ada, sehingga
 * `@IsOptional` tetap melewatinya. Dipakai dekorator `@Transform` pada DTO.
 * @param value Nilai mentah dari body request.
 */
export function toGradeText(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (value === null) return '';
  return String(value);
}

/**
 * Dekorator DTO: menormalkan nilai `grade` dari klien sebelum divalidasi
 * (`toGradeText`), supaya klien yang mengirim angka `12` tetap diterima
 * sebagai `'12'`. Dipakai pada field `grade` di setiap DTO, termasuk saat
 * field itu opsional (penanda opsionalnya tetap pada `@IsOptional`):
 * - `grade` tidak dikirim / `undefined` → tetap `undefined`, lolos `@IsOptional`;
 * - `grade: null` → `''`, ditolak `@IsIn(GRADES)` dengan `GRADE_MESSAGE`;
 * - angka atau teks → `String(value)`, lalu diperiksa terhadap `GRADES`.
 */
export function ToGradeText() {
  return Transform(({ value }) => toGradeText(value));
}

/**
 * Dekorator DTO: memastikan `grade` sah untuk `level` pada objek yang sama.
 *
 * DTO dengan `level` **wajib** (`RegisterDto`, `UpdateProfileDto`,
 * `CreateTryoutDto`) mendapat pemeriksaan penuh di sini. DTO dengan `level`
 * **opsional** (`OnboardingDto`, `UpdateTryoutDto`) tidak: bila `level` tidak
 * dikirim, dekorator ini meloloskan nilai apa pun dan layanan harus memvalidasi
 * ulang pasangan efektif — `profile.service.ts` untuk `OnboardingDto` (dto.level
 * ?? sesi.level) dan `tryouts.service.ts` untuk `UpdateTryoutDto` (dto.level ??
 * baris tersimpan) — supaya PATCH/POST parsial tidak bisa menyimpan pasangan
 * yang tidak cocok.
 * @param validationOptions Opsi class-validator, termasuk pesan galat.
 */
export function IsGradeForLevel(validationOptions?: ValidationOptions) {
  return (target: object, propertyName: string) => {
    registerDecorator({
      name: 'isGradeForLevel',
      target: target.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown, args) {
          const level = (args?.object as { level?: unknown } | undefined)
            ?.level;
          if (level === undefined || level === null) return true;
          return isGradeForLevel(level, value);
        },
        defaultMessage: () =>
          typeof validationOptions?.message === 'string'
            ? validationOptions.message
            : GRADE_LEVEL_MESSAGE,
      },
    });
  };
}
