import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, ilike, type SQL } from 'drizzle-orm';
import {
  GRADE_LEVEL_MESSAGE,
  GRADE_MESSAGE,
  LEVEL_MESSAGE,
  isEducationLevel,
  isGrade,
  isGradeForLevel,
} from '../../common/grades';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import {
  classesTable,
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
 * Keanggotaan peserta di kelas **bukan** bagian modul ini — model pendaftaran
 * (#43) yang menyimpan relasi eksplisit antara kelas dan peserta. Kelas di
 * sini tidak menyimpulkan anggotanya dari jenjang/tingkat.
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
}
