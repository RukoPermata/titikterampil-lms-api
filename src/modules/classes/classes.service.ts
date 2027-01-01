import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, ilike, inArray, type SQL } from 'drizzle-orm';
import {
  GRADE_LEVEL_MESSAGE,
  GRADE_MESSAGE,
  LEVEL_MESSAGE,
  isEducationLevel,
  isGrade,
  isGradeForLevel,
  matchStudentToClass,
} from '../../common/grades';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import {
  classEnrollmentsTable,
  classesTable,
  studentProfilesTable,
  usersTable,
  type Class,
  type EducationLevel,
  type Grade,
} from '../../database/schema';
import { CreateClassDto } from './dto/create-class.dto';
import { UpdateClassDto } from './dto/update-class.dto';

/** Pola uuid versi 4/7 — cukup untuk menolak teks bukan uuid sebelum ke Postgres. */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Filter daftar kelas (sudah berupa teks mentah dari query string). Nilai yang
 * tidak dikenal ditolak 400 oleh layanan — bukan hanya oleh DTO — karena
 * layanan juga dipanggil langsung oleh tes dan modul lain (mis. modul kelas
 * pengajar, #47).
 */
export interface ClassFilters {
  level?: string;
  grade?: string;
  teacherId?: string;
  q?: string;
}

/**
 * Bentuk satu kelas untuk klien — record mock frontend `{ id, title, level,
 * grade, teacherId }` ditambah `teacherName` dari JOIN dan cap waktu.
 * `teacherName` tidak pernah disalin ke baris `classes`: nama diambil dari
 * `users` saat dibaca, jadi penggantian nama pengguna langsung terlihat.
 */
export type ClassView = {
  id: string;
  title: string;
  level: EducationLevel;
  grade: Grade;
  teacherId: string | null;
  teacherName: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Satu peserta yang terdaftar di sebuah kelas (#43) untuk daftar
 * `GET /api/classes/:id/students`.
 *
 * `level`/`grade` adalah jenjang-kelas **profil** peserta saat ini (`null` bila
 * profil belum ada). Keduanya ikut dikirim semata-mata supaya layar admin bisa
 * menampilkan atau memperingatkan ketidakcocokan; keanggotaan itu sendiri
 * berasal dari baris `class_enrollments`, bukan dari perbandingan ini (ADR-0004).
 * `levelMismatch` = `true` bila profil peserta tidak cocok dengan jenjang-kelas
 * kelas ini — pendaftaran tetap sah dan diterima (bukan 400).
 */
export type ClassStudentView = {
  studentId: string;
  fullname: string;
  email: string;
  level: EducationLevel | null;
  grade: Grade | null;
  levelMismatch: boolean;
  enrolledAt: Date;
};

/**
 * Menyusun baris kelas + nama pengajar menjadi bentuk respons. Dipakai oleh
 * semua endpoint kelas supaya bentuknya satu: `findAll`, `findOne`, `create`,
 * `update`, dan `remove` mengembalikan objek dengan kunci yang sama persis.
 * @param row Baris kelas beserta nama pengajar hasil LEFT JOIN `users`.
 */
function toView(row: { class: Class; teacherName: string | null }): ClassView {
  const entity = row.class;
  return {
    id: entity.id,
    title: entity.title,
    level: entity.level,
    grade: entity.grade,
    teacherId: entity.teacherId,
    teacherName: row.teacherName,
    createdAt: entity.createdAt,
    updatedAt: entity.updatedAt,
  };
}

/**
 * Layanan manajemen kelas (#42).
 *
 * Satu kelas = nama, jenjang, tingkat kelas, dan (opsional) satu pengajar
 * pemilik. Jenjang dan tingkat memakai kosakata bersama `src/common/grades.ts`
 * (ADR-0002): kelas jenjang SMA berkelas "12" dan peserta berjenjang SMA
 * kelas "12" adalah pasangan yang sama, dan `isGradeForLevel` menjaga
 * keduanya tidak pernah bercampur (kelas SD tidak bisa berkelas "12").
 *
 * Keanggotaan peserta di kelas disimpan di tabel `class_enrollments` (#43,
 * ADR-0004) — relasi eksplisit kelas ↔ peserta dengan batasan unik, bukan
 * disimpulkan dari jenjang/tingkat. `listStudents`, `enrollStudents`, dan
 * `removeStudent` di bawah mengelolanya; jenjang/tingkat yang tidak cocok
 * hanya dilaporkan (`levelMismatch`), tidak menolak pendaftaran.
 */
@Injectable()
export class ClassesService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  /** Status kesiapan modul, sama seperti modul lain (`GET /api/classes/status`). */
  getModuleInfo() {
    return {
      module: 'classes',
      databaseConnected: Boolean(this.db),
    };
  }

  /**
   * Query dasar: kelas + nama pengajarnya.
   *
   * LEFT JOIN, bukan INNER: kelas tanpa pengajar (`teacher_id` null) tetap
   * harus muncul di daftar admin — pengajar belum ditugaskan adalah keadaan
   * sah, bukan kelas yang hilang.
   */
  private baseQuery() {
    return this.db
      .select({
        class: classesTable,
        teacherName: usersTable.fullname,
      })
      .from(classesTable)
      .leftJoin(usersTable, eq(classesTable.teacherId, usersTable.id));
  }

  /**
   * Daftar kelas untuk layar admin dan modul kelas pengajar (#47), terurut
   * judul.
   *
   * Filter: `level`, `grade`, `teacherId`, dan `q` (pencarian judul kelas,
   * tidak peka huruf besar/kecil). Nilai enum yang tidak dikenal dijawab 400
   * dengan pesan baku yang sama seperti DTO; `level` dan `grade` yang saling
   * tidak cocok (`level=SMA&grade=4`) menghasilkan daftar kosong, bukan galat —
   * hasil filter yang kosong bukan masukan yang salah.
   */
  async findAll(filters: ClassFilters = {}): Promise<ClassView[]> {
    const conditions: SQL[] = [];

    const level = filters.level?.trim();
    if (level) {
      if (!isEducationLevel(level)) {
        throw new BadRequestException(LEVEL_MESSAGE);
      }
      conditions.push(eq(classesTable.level, level));
    }

    const grade = filters.grade?.trim();
    if (grade) {
      if (!isGrade(grade)) {
        throw new BadRequestException(GRADE_MESSAGE);
      }
      conditions.push(eq(classesTable.grade, grade));
    }

    const teacherId = filters.teacherId?.trim();
    if (teacherId) {
      // Divalidasi di sini juga (bukan hanya DTO) supaya panggilan layanan
      // langsung (#47) tidak menyerahkan teks bukan uuid ke Postgres → 500.
      if (!UUID_PATTERN.test(teacherId)) {
        throw new BadRequestException('ID pengajar tidak valid.');
      }
      conditions.push(eq(classesTable.teacherId, teacherId));
    }

    const q = filters.q?.trim();
    if (q) {
      conditions.push(ilike(classesTable.title, `%${q}%`));
    }

    const rows =
      conditions.length > 0
        ? await this.baseQuery()
            .where(and(...conditions))
            .orderBy(asc(classesTable.title))
        : await this.baseQuery().orderBy(asc(classesTable.title));

    return rows.map(toView);
  }

  /**
   * Detail satu kelas beserta nama pengajarnya, atau 404 bila tidak ada.
   * Id yang bukan uuid tidak pernah sampai ke sini — `ParseUUIDPipe` di
   * controller menolaknya lebih dulu (400).
   */
  async findOne(id: string): Promise<ClassView> {
    const [row] = await this.baseQuery()
      .where(eq(classesTable.id, id))
      .limit(1);

    if (!row) {
      throw new NotFoundException(`Kelas dengan ID ${id} tidak ditemukan.`);
    }

    return toView(row);
  }

  /**
   * Membuat satu kelas baru (#42).
   *
   * Aturan:
   * - `grade` harus termasuk jenjang `level` (`isGradeForLevel`) — kelas SD
   *   berkelas "12" ditolak 400 walau DTO sudah memeriksanya, karena layanan
   *   bisa dipanggil tanpa lewat HTTP.
   * - `teacherId` bila dikirim harus akun berperan `teacher`: id yang tidak
   *   ada → 404 (`Pengajar tidak ditemukan.`), akun yang ada tetapi bukan
   *   pengajar (peserta/admin) → 400. Admin tidak boleh tanpa sengaja
   *   menugaskan peserta sebagai pengajar kelas hanya karena id-nya ada.
   */
  async create(dto: CreateClassDto): Promise<ClassView> {
    if (!isGradeForLevel(dto.level, dto.grade)) {
      throw new BadRequestException(GRADE_LEVEL_MESSAGE);
    }

    const teacherId =
      dto.teacherId !== undefined && dto.teacherId !== null
        ? await this.assertTeacher(dto.teacherId)
        : null;

    const [created] = await this.db
      .insert(classesTable)
      .values({
        title: dto.title.trim(),
        level: dto.level,
        grade: dto.grade,
        teacherId,
      })
      .returning({ id: classesTable.id });

    return this.findOne(created.id);
  }

  /**
   * Mengubah sebagian satu kelas (#42) — nama, jenjang, tingkat, dan/atau
   * pengajar.
   *
   * Pasangan jenjang-kelas diperiksa terhadap nilai **efektif** (nilai DTO
   * bila dikirim, nilai baris tersimpan bila tidak): `PATCH { "grade": "12" }`
   * pada kelas SD tetap ditolak 400 walau `level` tidak ikut dikirim (pola
   * yang sama dengan `TryoutsService.update`, ADR-0002).
   *
   * Menugaskan pengajar cukup lewat `PATCH /api/classes/:id` dengan
   * `teacherId` (aturan pengajar yang sama seperti `create`); `teacherId: null`
   * melepas pengajar dari kelas. `teacherId` yang tidak dikirim membiarkan
   * penugasan tersimpan apa adanya.
   */
  async update(id: string, dto: UpdateClassDto): Promise<ClassView> {
    const existing = await this.findOne(id);

    if (
      (dto.level !== undefined || dto.grade !== undefined) &&
      !isGradeForLevel(dto.level ?? existing.level, dto.grade ?? existing.grade)
    ) {
      throw new BadRequestException(GRADE_LEVEL_MESSAGE);
    }

    const teacherId =
      dto.teacherId === undefined
        ? existing.teacherId
        : dto.teacherId === null
          ? null
          : await this.assertTeacher(dto.teacherId);

    await this.db
      .update(classesTable)
      .set({
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.level !== undefined ? { level: dto.level } : {}),
        ...(dto.grade !== undefined ? { grade: dto.grade } : {}),
        teacherId,
        updatedAt: new Date(),
      })
      .where(eq(classesTable.id, id));

    return this.findOne(id);
  }

  /**
   * Menghapus satu kelas, atau 404 bila tidak ada. Bentuk respons mengikuti
   * `tryouts` dan `vouchers`: `{ message, data }` dengan baris yang dihapus
   * (termasuk nama pengajarnya, dibaca sebelum barisnya hilang).
   */
  async remove(id: string) {
    const existing = await this.findOne(id);

    await this.db.delete(classesTable).where(eq(classesTable.id, id));

    return {
      message: 'Kelas berhasil dihapus',
      data: existing,
    };
  }

  /**
   * Memastikan `teacherId` menunjuk akun berperan `teacher` dan
   * mengembalikan id-nya.
   *
   * - akun tidak ditemukan → 404 `Pengajar tidak ditemukan.`
   * - akun ada tetapi bukan pengajar (peserta/admin) → 400
   *   `Akun yang dipilih bukan pengajar.`
   */
  private async assertTeacher(teacherId: string): Promise<string> {
    const [teacher] = await this.db
      .select({ id: usersTable.id, role: usersTable.role })
      .from(usersTable)
      .where(eq(usersTable.id, teacherId))
      .limit(1);

    if (!teacher) {
      throw new NotFoundException('Pengajar tidak ditemukan.');
    }
    if (teacher.role !== 'teacher') {
      throw new BadRequestException('Akun yang dipilih bukan pengajar.');
    }

    return teacher.id;
  }

  /**
   * Daftar peserta yang terdaftar di satu kelas (#43), terurut nama, untuk
   * layar admin dan tampilan monitoring pengajar (#47).
   *
   * Sumber keanggotaan hanya tabel `class_enrollments`: peserta yang
   * jenjang/tingkat profilnya sama dengan kelas **tidak** ikut muncul bila
   * tidak pernah didaftarkan (ADR-0004). Kelas yang tidak ada → 404.
   *
   * @param classId Id kelas (uuid).
   */
  async listStudents(classId: string): Promise<ClassStudentView[]> {
    const kelas = await this.findOne(classId);
    return this.toStudentViews(classId, kelas);
  }

  /**
   * Menyusun baris keanggotaan mentah (`studentsOf`) menjadi bentuk respons
   * peserta kelas, termasuk penanda `levelMismatch`.
   * @param classId Id kelas.
   * @param kelas Kelas yang sudah dibaca (jenjang-kelas untuk pembanding).
   */
  private async toStudentViews(
    classId: string,
    kelas: ClassView,
  ): Promise<ClassStudentView[]> {
    const students = await this.studentsOf(classId);

    return students.map((row) => ({
      studentId: row.studentId,
      fullname: row.fullname,
      email: row.email,
      level: row.level,
      grade: row.grade,
      // `levelMismatch` = "profilnya tidak cocok dengan kelas", bukan "profil
      // belum diukur": peserta tanpa profil (`level` null) tidak ditandai
      // keliru — ia tetap anggota sah, hanya jenjangnya belum diketahui.
      levelMismatch:
        row.level !== null &&
        !matchStudentToClass(row.level, row.grade, kelas.level, kelas.grade),
      enrolledAt: row.enrolledAt,
    }));
  }

  /**
   * Mendaftarkan satu atau beberapa peserta ke satu kelas (#43) — tindakan
   * admin yang eksplisit. Mengembalikan `{ message, added, skipped, data }`:
   *
   * - `added`  : peserta yang barisnya baru dibuat;
   * - `skipped`: id yang sudah terdaftar sebelumnya (tidak ditulis ulang);
   * - `data`   : seluruh peserta kelas setelah pendaftaran, sama seperti
   *   `GET /api/classes/:id/students`.
   *
   * Idempoten: mendaftarkan peserta yang sudah terdaftar tidak 409 —
   * `ON CONFLICT DO NOTHING` pada indeks unik `(class_id, student_id)`
   * menjawabnya sebagai `skipped`. Id yang dikirim berulang dalam satu array
   * dihitung sekali.
   *
   * Aturan per id (semua diperiksa sebelum satu baris pun ditulis):
   * - bukan uuid, atau array kosong → 400;
   * - akun tidak ada → 404 `Peserta tidak ditemukan.`;
   * - akun ada tetapi tidak berperan `student` (pengajar/admin) → 400
   *   `Akun yang dipilih bukan peserta.`;
   * - kelas tidak ada → 404.
   *
   * Jenjang/tingkat profil peserta **tidak** dicocokkan dengan kelas dan
   * pendaftaran tidak ditolak karenanya (ADR-0004): keanggotaan adalah
   * keputusan admin, dan ketidakcocokan hanya dilaporkan lewat `levelMismatch`
   * di daftar peserta.
   *
   * @param classId Id kelas (uuid).
   * @param studentIds Daftar id peserta (uuid) yang didaftarkan.
   * @param enrolledBy Id admin yang mendaftarkan, dicatat di `enrolled_by`.
   */
  async enrollStudents(
    classId: string,
    studentIds: string[],
    enrolledBy?: string,
  ) {
    // Penelepon langsung bisa saja mengirim elemen bukan string; jangan
    // `TypeError` → 500, melainkan 400 yang sama seperti DTO.
    if (studentIds.some((id) => typeof id !== 'string')) {
      throw new BadRequestException('ID peserta tidak valid.');
    }
    const unik = [...new Set(studentIds.map((id) => id.trim()))];

    if (unik.length === 0) {
      throw new BadRequestException('Pilih minimal satu peserta.');
    }
    if (unik.some((id) => !UUID_PATTERN.test(id))) {
      throw new BadRequestException('ID peserta tidak valid.');
    }

    // Kelas harus ada sebelum peserta diperiksa: 404 kelas lebih dulu daripada
    // 404/400 peserta, supaya admin tahu kelasnya sendiri yang salah.
    const kelas = await this.findOne(classId);
    await this.assertStudents(unik);

    const inserted = await this.db
      .insert(classEnrollmentsTable)
      .values(
        unik.map((studentId) => ({
          classId,
          studentId,
          enrolledBy: enrolledBy ?? null,
        })),
      )
      .onConflictDoNothing()
      .returning({ studentId: classEnrollmentsTable.studentId });

    const addedIds = new Set(inserted.map((row) => row.studentId));
    const added = unik.filter((id) => addedIds.has(id));
    const skipped = unik.filter((id) => !addedIds.has(id));

    return {
      message: 'Peserta berhasil didaftarkan',
      added,
      skipped,
      data: await this.toStudentViews(classId, kelas),
    };
  }

  /**
   * Melepas satu peserta dari satu kelas (#43). Kelas yang tidak ada → 404
   * `Kelas dengan ID ... tidak ditemukan.`; peserta yang bukan anggota kelas
   * ini → 404 `Peserta tidak terdaftar di kelas ini.` — melepas keanggotaan
   * yang tidak ada bukan operasi berhasil.
   *
   * Bentuk respons mengikuti `remove` kelas: `{ message, data }` dengan baris
   * keanggotaan yang dihapus.
   *
   * @param classId Id kelas (uuid).
   * @param studentId Id peserta (uuid).
   */
  async removeStudent(classId: string, studentId: string) {
    await this.findOne(classId);

    const [removed] = await this.db
      .delete(classEnrollmentsTable)
      .where(
        and(
          eq(classEnrollmentsTable.classId, classId),
          eq(classEnrollmentsTable.studentId, studentId),
        ),
      )
      .returning({
        classId: classEnrollmentsTable.classId,
        studentId: classEnrollmentsTable.studentId,
        enrolledAt: classEnrollmentsTable.enrolledAt,
      });

    if (!removed) {
      throw new NotFoundException('Peserta tidak terdaftar di kelas ini.');
    }

    return {
      message: 'Peserta berhasil dilepas dari kelas',
      data: removed,
    };
  }

  /**
   * Membaca peserta terdaftar satu kelas beserta nama, email, dan
   * jenjang-kelas profilnya.
   *
   * LEFT JOIN `student_profiles`: profil belum dibuat adalah keadaan sah —
   * peserta tetap anggota kelas walau jenjangnya belum diisi (`level`/`grade`
   * `null`), jadi INNER JOIN akan menyembunyikannya diam-diam.
   *
   * @param classId Id kelas.
   */
  private async studentsOf(classId: string) {
    return this.db
      .select({
        studentId: classEnrollmentsTable.studentId,
        fullname: usersTable.fullname,
        email: usersTable.email,
        level: studentProfilesTable.level,
        grade: studentProfilesTable.grade,
        enrolledAt: classEnrollmentsTable.enrolledAt,
      })
      .from(classEnrollmentsTable)
      .innerJoin(usersTable, eq(classEnrollmentsTable.studentId, usersTable.id))
      .leftJoin(
        studentProfilesTable,
        eq(studentProfilesTable.userId, classEnrollmentsTable.studentId),
      )
      .where(eq(classEnrollmentsTable.classId, classId))
      .orderBy(asc(usersTable.fullname));
  }

  /**
   * Memastikan seluruh id peserta yang akan didaftarkan menunjuk akun
   * berperan `student`. Diperiksa sebelum satu baris pun ditulis supaya
   * daftar yang berisi satu akun salah tidak terdaftar sebagian.
   *
   * - tidak ada akunnya → 404 `Peserta tidak ditemukan.`
   * - akun ada tetapi pengajar/admin → 400 `Akun yang dipilih bukan peserta.`
   *
   * @param studentIds Daftar id peserta (sudah unik dan uuid).
   */
  private async assertStudents(studentIds: string[]): Promise<void> {
    const akun = await this.db
      .select({ id: usersTable.id, role: usersTable.role })
      .from(usersTable)
      .where(inArray(usersTable.id, studentIds));

    const perId = new Map(akun.map((row) => [row.id, row.role]));

    for (const studentId of studentIds) {
      const role = perId.get(studentId);
      if (!role) {
        throw new NotFoundException('Peserta tidak ditemukan.');
      }
      if (role !== 'student') {
        throw new BadRequestException('Akun yang dipilih bukan peserta.');
      }
    }
  }
}
