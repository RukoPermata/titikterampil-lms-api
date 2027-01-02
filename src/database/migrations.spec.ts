import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Folder migrasi relatif terhadap root repo, tempat `drizzle-kit` menulis output. */
const MIGRATIONS_DIR = join(__dirname, '..', '..', 'drizzle');

/**
 * Membaca nama seluruh folder migrasi di `drizzle/`, terurut, seperti yang
 * ditemukan oleh `drizzle-orm` migrator saat `npm run db:migrate` dijalankan.
 * @returns Daftar nama folder migrasi, terurut menaik.
 */
function readMigrationFolders(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * Menggabungkan seluruh SQL migrasi, berurutan, menjadi satu skrip.
 * @returns Seluruh pernyataan SQL dari semua migrasi yang ada.
 */
function readAllMigrationSql(): string {
  return readMigrationFolders()
    .map((name) =>
      readFileSync(join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8'),
    )
    .join('\n');
}

/** Tabel yang harus ada setelah baseline diterapkan, tanpa tabel meta drizzle. */
const APPLICATION_TABLES = [
  'users',
  'student_profiles',
  'auth_otp_challenges',
  'sessions',
  'tryouts',
  'tryout_subtests',
  'cbt_attempts',
  'vouchers',
  'essay_submissions',
  'transactions',
  'questions',
  'question_subtests',
  'classes',
  'class_enrollments',
  'class_materials',
  'assignments',
  'assignment_submissions',
];

/** Tipe enum yang harus ada setelah baseline diterapkan. */
const ENUM_TYPES = [
  'user_role',
  'auth_provider',
  'education_level',
  'grade',
  'grading_status',
  'transaction_status',
  'material_type',
];

/** Jenis materi baku, sama dengan enum `material_type` dan aksi `saveMaterial` frontend (#44). */
const MATERIAL_TYPE_VALUES = ['text', 'document', 'video'];

/** Status transaksi baku, sama dengan enum `transaction_status` dan mock frontend (#39). */
const TRANSACTION_STATUS_VALUES = [
  'Menunggu',
  'Berhasil',
  'Gagal',
  'Kedaluwarsa',
];

/** Nilai tingkat kelas baku, sama dengan enum `grade` dan `GRADES` (ADR-0002). */
const GRADE_VALUES = [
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
];

/** Mengambil seluruh nama tabel yang dibuat oleh skrip SQL migrasi. */
function createdTables(sql: string): Set<string> {
  return new Set(
    [...sql.matchAll(/CREATE TABLE "([^"]+)"/g)].map((match) => match[1]),
  );
}

/** Mengambil seluruh nama tipe enum yang dibuat oleh skrip SQL migrasi. */
function createdEnums(sql: string): Set<string> {
  return new Set(
    [...sql.matchAll(/CREATE TYPE "([^"]+)"/g)].map((match) => match[1]),
  );
}

describe('Migrasi baseline database', () => {
  const sql = readAllMigrationSql();

  it('hanya ada satu folder migrasi', () => {
    expect(readMigrationFolders()).toHaveLength(1);
  });

  it('satu migrasi baseline membuat seluruh tabel aplikasi', () => {
    const tables = createdTables(sql);

    for (const table of APPLICATION_TABLES) {
      expect(tables.has(table)).toBe(true);
    }
  });

  it('satu migrasi baseline membuat seluruh tipe enum, tanpa enum lain', () => {
    const enums = createdEnums(sql);

    for (const type of ENUM_TYPES) {
      expect(enums.has(type)).toBe(true);
    }
    expect(enums).toEqual(new Set(ENUM_TYPES));
  });

  it('definisi tabel users lama sudah tidak ada', () => {
    expect(sql).not.toContain('whatsapp_id');
  });

  it('tabel users memakai id uuid dan email unik, bukan serial', () => {
    const usersTable = sql.match(/CREATE TABLE "users" \(([\s\S]*?)\n\);/)?.[1];
    expect(usersTable).toBeDefined();
    expect(usersTable).toContain(
      '"id" uuid PRIMARY KEY DEFAULT gen_random_uuid()',
    );
    expect(usersTable).toContain('"email" varchar(255) NOT NULL UNIQUE');
    expect(usersTable).not.toContain('serial');
  });

  it('tidak ada migrasi tersisa yang merujuk skema lama', () => {
    expect(sql).not.toMatch(/ALTER TABLE "?users"?/i);
    expect(sql).not.toContain('DROP TABLE');
  });

  it('enum baku (grade, transaction_status, material_type) sesuai domain', () => {
    const readEnum = (name: string) => {
      const def = sql.match(
        new RegExp(`CREATE TYPE "${name}" AS ENUM\\(([^)]*)\\);`),
      )?.[1];
      return [...(def ?? '').matchAll(/'([^']*)'/g)].map((m) => m[1]);
    };
    expect(readEnum('grade')).toEqual(GRADE_VALUES);
    expect(readEnum('transaction_status')).toEqual(TRANSACTION_STATUS_VALUES);
    expect(readEnum('material_type')).toEqual(MATERIAL_TYPE_VALUES);
  });
});
