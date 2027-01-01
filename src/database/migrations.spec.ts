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

  it('enum grade memuat seluruh tingkat kelas baku dan dipakai student_profiles.grade', () => {
    const enumDefinition = sql.match(
      /CREATE TYPE "grade" AS ENUM\(([^)]*)\);/,
    )?.[1];
    expect(enumDefinition).toBeDefined();
    const values = [...(enumDefinition ?? '').matchAll(/'([^']*)'/g)].map(
      (match) => match[1],
    );
    expect(values).toEqual(GRADE_VALUES);

    const studentProfiles = sql.match(
      /CREATE TABLE "student_profiles" \(([\s\S]*?)\n\);/,
    )?.[1];
    expect(studentProfiles).toContain('"grade" "grade" NOT NULL');
    expect(studentProfiles).not.toMatch(/"grade" varchar/);
  });

  it('enum transaction_status memuat status baku mock frontend dan dipakai transactions.status (#39)', () => {
    const enumDefinition = sql.match(
      /CREATE TYPE "transaction_status" AS ENUM\(([^)]*)\);/,
    )?.[1];
    expect(enumDefinition).toBeDefined();
    const values = [...(enumDefinition ?? '').matchAll(/'([^']*)'/g)].map(
      (match) => match[1],
    );
    expect(values).toEqual(TRANSACTION_STATUS_VALUES);

    const transactions = sql.match(
      /CREATE TABLE "transactions" \(([\s\S]*?)\n\);/,
    )?.[1];
    expect(transactions).toContain(
      `"status" "transaction_status" DEFAULT 'Menunggu'::"transaction_status" NOT NULL`,
    );
    // Satu transaksi merujuk satu peserta dan satu paket; keduanya wajib.
    expect(transactions).toMatch(/"student_id" uuid NOT NULL/);
    expect(transactions).toMatch(/"tryout_id" integer NOT NULL/);
    expect(transactions).toMatch(/"amount" integer NOT NULL/);
  });

  it('tabel classes memakai enum jenjang/kelas yang sama dan pengajar opsional (#42)', () => {
    const classes = sql.match(/CREATE TABLE "classes" \(([\s\S]*?)\n\);/)?.[1];
    expect(classes).toBeDefined();
    // Kelas tidak punya enum sendiri: jenjang dan tingkatnya memakai enum yang
    // sama dengan profil peserta, jadi "12" pada kelas = "12" pada siswa (ADR-0002).
    expect(classes).toContain('"level" "education_level" NOT NULL');
    expect(classes).toContain('"grade" "grade" NOT NULL');
    expect(classes).not.toMatch(/"grade" varchar/);
    expect(classes).not.toMatch(/"level" varchar/);
    expect(classes).toContain('"title" varchar(255) NOT NULL');
    // Pengajar boleh kosong; akun pengajar yang dihapus mengosongkan kolomnya,
    // bukan menghapus kelas (kelas tanpa pengajar tetap sah).
    expect(classes).toMatch(/"teacher_id" uuid,/);
    expect(classes).not.toMatch(/"teacher_id" uuid NOT NULL/);
    expect(sql).toContain(
      'ALTER TABLE "classes" ADD CONSTRAINT "classes_teacher_id_users_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE SET NULL;',
    );
  });

  it('tabel class_enrollments adalah relasi eksplisit kelas ↔ peserta dengan batasan unik (#43)', () => {
    const enrollments = sql.match(
      /CREATE TABLE "class_enrollments" \(([\s\S]*?)\n\);/,
    )?.[1];
    expect(enrollments).toBeDefined();
    // Pendaftaran selalu merujuk satu kelas dan satu peserta; keduanya wajib.
    expect(enrollments).toMatch(/"class_id" uuid NOT NULL/);
    expect(enrollments).toMatch(/"student_id" uuid NOT NULL/);
    expect(enrollments).toContain('"enrolled_at" timestamp with time zone');
    // Satu peserta hanya boleh tercatat sekali per kelas — batasan keanggotaan
    // yang diminta tiket #43.
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "class_enrollments_class_student_unique" ON "class_enrollments" ("class_id","student_id");',
    );
    // "Kelas milik seorang peserta" (#44/#47) mencari lewat student_id.
    expect(sql).toContain(
      'CREATE INDEX "class_enrollments_student_id" ON "class_enrollments" ("student_id");',
    );
    // Menghapus kelas atau akun peserta melepas keanggotaannya.
    expect(sql).toContain(
      'ALTER TABLE "class_enrollments" ADD CONSTRAINT "class_enrollments_class_id_classes_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE;',
    );
    expect(sql).toContain(
      'ALTER TABLE "class_enrollments" ADD CONSTRAINT "class_enrollments_student_id_users_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE;',
    );
    // Jejak admin yang mendaftarkan: SET NULL, bukan CASCADE — menghapus akun
    // admin tidak boleh ikut menghapus baris keanggotaan peserta.
    expect(sql).toContain(
      'ALTER TABLE "class_enrollments" ADD CONSTRAINT "class_enrollments_enrolled_by_users_id_fkey" FOREIGN KEY ("enrolled_by") REFERENCES "users"("id") ON DELETE SET NULL;',
    );
  });

  it('tabel class_materials menyimpan jenis, isi/tautan, dan urutan materi kelas (#44)', () => {
    const materials = sql.match(
      /CREATE TABLE "class_materials" \(([\s\S]*?)\n\);/,
    )?.[1];
    expect(materials).toBeDefined();
    // Materi selalu milik satu kelas dan selalu dijaga judul + jenisnya.
    expect(materials).toMatch(/"class_id" uuid NOT NULL/);
    expect(materials).toContain('"title" varchar(255) NOT NULL');
    expect(materials).toContain('"type" "material_type" NOT NULL');
    // Isi teks dan tautan boleh kosong — pasangan jenis ↔ isi dijaga layanan,
    // bukan CHECK constraint (tidak ada tabel lain yang memakai CHECK).
    expect(materials).toMatch(/"content" text,/);
    expect(materials).toMatch(/"url" text,/);
    // Urutan tampil: bilangan bulat, default 0 (paling atas).
    expect(materials).toContain('"position" integer DEFAULT 0 NOT NULL');
    expect(materials).toContain('"created_at" timestamp with time zone');
    expect(materials).toContain('"updated_at" timestamp with time zone');
    // "Materi satu kelas, terurut" dilayani indeks gabungan ini.
    expect(sql).toContain(
      'CREATE INDEX "class_materials_class_position" ON "class_materials" ("class_id","position");',
    );
    // Menghapus kelas menghapus materinya; menghapus akun pencatat hanya
    // mengosongkan kolomnya.
    expect(sql).toContain(
      'ALTER TABLE "class_materials" ADD CONSTRAINT "class_materials_class_id_classes_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE;',
    );
    expect(sql).toContain(
      'ALTER TABLE "class_materials" ADD CONSTRAINT "class_materials_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;',
    );
  });

  it('enum material_type memuat teks, dokumen, dan tautan video (#44)', () => {
    const enumDefinition = sql.match(
      /CREATE TYPE "material_type" AS ENUM\(([^)]*)\);/,
    )?.[1];
    expect(enumDefinition).toBeDefined();
    const values = [...(enumDefinition ?? '').matchAll(/'([^']*)'/g)].map(
      (match) => match[1],
    );
    expect(values).toEqual(MATERIAL_TYPE_VALUES);
  });

  it('tabel assignments menyimpan judul, petunjuk, dan tenggat tugas kelas (#45)', () => {
    const assignments = sql.match(
      /CREATE TABLE "assignments" \(([\s\S]*?)\n\);/,
    )?.[1];
    expect(assignments).toBeDefined();
    // Tugas selalu milik satu kelas; judul dan petunjuk wajib diisi.
    expect(assignments).toMatch(/"class_id" uuid NOT NULL/);
    expect(assignments).toContain('"title" varchar(255) NOT NULL');
    expect(assignments).toContain('"instructions" text NOT NULL');
    // Tenggat boleh kosong (`null` = tugas tanpa tenggat) — keputusan modul
    // assignments; bila diisi, bentuk ISO 8601 dijaga DTO + layanan.
    expect(assignments).toMatch(/"due_at" timestamp with time zone,/);
    expect(assignments).not.toMatch(
      /"due_at" timestamp with time zone NOT NULL/,
    );
    expect(assignments).toContain('"created_at" timestamp with time zone');
    expect(assignments).toContain('"updated_at" timestamp with time zone');
    // "Tugas satu kelas, terurut tenggat" dilayani indeks gabungan ini.
    expect(sql).toContain(
      'CREATE INDEX "assignments_class_due_at" ON "assignments" ("class_id","due_at");',
    );
    // Menghapus kelas menghapus tugasnya; menghapus akun pencatat hanya
    // mengosongkan kolomnya.
    expect(sql).toContain(
      'ALTER TABLE "assignments" ADD CONSTRAINT "assignments_class_id_classes_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE;',
    );
    expect(sql).toContain(
      'ALTER TABLE "assignments" ADD CONSTRAINT "assignments_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;',
    );
  });

  it('tabel assignment_submissions menyimpan jawaban teks dengan batasan satu pengumpulan per peserta per tugas (#45) dan kolom penilaian yang boleh kosong (#46)', () => {
    const submissions = sql.match(
      /CREATE TABLE "assignment_submissions" \(([\s\S]*?)\n\);/,
    )?.[1];
    expect(submissions).toBeDefined();
    // Pengumpulan selalu merujuk satu tugas dan satu peserta; jawaban wajib.
    expect(submissions).toMatch(/"assignment_id" uuid NOT NULL/);
    expect(submissions).toMatch(/"student_id" uuid NOT NULL/);
    expect(submissions).toContain('"answer" text NOT NULL');
    expect(submissions).toContain('"submitted_at" timestamp with time zone');
    expect(submissions).toContain('"updated_at" timestamp with time zone');
    // Satu peserta hanya boleh mengumpulkan satu tugas sekali — mengubah
    // jawaban adalah UPDATE baris yang sama, bukan baris kedua.
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "assignment_submissions_assignment_student_unique" ON "assignment_submissions" ("assignment_id","student_id");',
    );
    // "Pengumpulan milik seorang peserta" mencari lewat student_id.
    expect(sql).toContain(
      'CREATE INDEX "assignment_submissions_student_id" ON "assignment_submissions" ("student_id");',
    );
    // Menghapus tugas atau akun peserta menghapus pengumpulannya.
    expect(sql).toContain(
      'ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_assignment_id_assignments_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "assignments"("id") ON DELETE CASCADE;',
    );
    expect(sql).toContain(
      'ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_student_id_users_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE;',
    );
    // Penilaian tugas (tiket #46) menempel pada baris pengumpulan: `score` dan
    // `feedback` boleh kosong (`null` = belum dinilai) dan jejak penilaiannya
    // (`graded_at`, `graded_by`) ikut di sini — bukan tabel penilaian kedua,
    // dan antrean esai tryout (`essay_submissions`) tidak dipakai ulang.
    expect(submissions).toMatch(/"score" integer,/);
    expect(submissions).not.toMatch(/"score" integer NOT NULL/);
    expect(submissions).toMatch(/"feedback" text,/);
    expect(submissions).not.toMatch(/"feedback" text NOT NULL/);
    expect(submissions).toMatch(/"graded_at" timestamp with time zone,/);
    expect(submissions).not.toMatch(
      /"graded_at" timestamp with time zone NOT NULL/,
    );
    expect(submissions).toMatch(/"graded_by" uuid,/);
    // Antrean penilaian pengajar (#46): "pengumpulan satu tugas yang belum
    // dinilai" disaring lewat `score IS NULL`, jadi `score` ikut di indeks.
    expect(sql).toContain(
      'CREATE INDEX "assignment_submissions_assignment_score" ON "assignment_submissions" ("assignment_id","score");',
    );
    // Menghapus akun pengajar yang menilai mengosongkan jejaknya, bukan
    // menghapus nilai peserta (SET NULL, bukan CASCADE).
    expect(sql).toContain(
      'ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_graded_by_users_id_fkey" FOREIGN KEY ("graded_by") REFERENCES "users"("id") ON DELETE SET NULL;',
    );
  });
});
