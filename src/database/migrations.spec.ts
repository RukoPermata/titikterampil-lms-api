import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Folder migrasi relatif terhadap root repo, tempat `drizzle-kit` menulis output. */
const FOLDER_MIGRASI = join(__dirname, '..', '..', 'drizzle');

/**
 * Membaca seluruh berkas migrasi SQL di folder `drizzle/` seperti yang dibaca
 * oleh `drizzle-orm` migrator saat `npm run db:migrate` dijalankan.
 * @returns {string[]} Daftar nama folder migrasi, terurut.
 */
function bacaFolderMigrasi(): string[] {
  return readdirSync(FOLDER_MIGRASI, { withFileTypes: true })
    .filter((entri) => entri.isDirectory())
    .map((entri) => entri.name)
    .sort();
}

/**
 * Menggabungkan semua SQL migrasi in-order menjadi satu skrip.
 * @returns {string} Seluruh pernyataan SQL dari semua migrasi.
 */
function bacaSemuaSql(): string {
  return bacaFolderMigrasi()
    .map((nama) =>
      readFileSync(join(FOLDER_MIGRASI, nama, 'migration.sql'), 'utf8'),
    )
    .join('\n');
}

/** Tabel yang harus ada setelah baseline diterapkan, tanpa tabel meta drizzle. */
const TABEL_APLIKASI = [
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
const TIPE_ENUM = [
  'user_role',
  'auth_provider',
  'education_level',
  'grading_status',
];

describe('Migrasi baseline database', () => {
  it('hanya ada satu folder migrasi', () => {
    expect(bacaFolderMigrasi()).toHaveLength(1);
  });

  it('satu migrasi baseline membuat seluruh tabel aplikasi', () => {
    const sql = bacaSemuaSql();

    for (const table of TABEL_APLIKASI) {
      expect(sql).toContain(`CREATE TABLE "${table}"`);
    }
  });

  it('satu migrasi baseline membuat seluruh tipe enum', () => {
    const sql = bacaSemuaSql();

    for (const type of TIPE_ENUM) {
      expect(sql).toContain(`CREATE TYPE "${type}"`);
    }
  });

  it('definisi tabel users lama sudah tidak ada', () => {
    const sql = bacaSemuaSql();

    expect(sql).not.toContain('whatsapp_id');
    expect(sql).toContain(
      '"email" varchar(255) NOT NULL UNIQUE',
    );
  });

  it('tidak ada migrasi tersisa yang merujuk skema lama', () => {
    const sql = bacaSemuaSql();

    expect(sql).not.toContain('ALTER TABLE "users"');
    expect(sql).not.toContain('DROP TABLE');
  });
});
