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
  'questions',
  'question_subtests',
];

/** Tipe enum yang harus ada setelah baseline diterapkan. */
const ENUM_TYPES = [
  'user_role',
  'auth_provider',
  'education_level',
  'grading_status',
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

  it('satu migrasi baseline membuat seluruh tipe enum', () => {
    const enums = createdEnums(sql);

    for (const type of ENUM_TYPES) {
      expect(enums.has(type)).toBe(true);
    }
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
});
