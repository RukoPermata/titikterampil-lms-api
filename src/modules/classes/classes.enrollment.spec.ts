import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DrizzleDB } from '../../database/database.module';
import { ClassesService } from './classes.service';

const KELAS_ID = '11111111-1111-4111-8111-111111111111';
const GURU_ID = '22222222-2222-4222-8222-222222222222';
/** Admin yang mendaftarkan peserta (aktor sesi `@CurrentUser()`, bukan pengajar). */
const ADMIN_ID = '55555555-5555-4555-8555-555555555555';
const SISWA_ID = '33333333-3333-4333-8333-333333333333';
const SISWA_LAIN_ID = '44444444-4444-4444-8444-444444444444';

const kelasSma12 = {
  id: KELAS_ID,
  title: 'Matematika Persiapan Kelas 12',
  level: 'SMA',
  grade: '12',
  teacherId: GURU_ID,
  createdAt: new Date('2027-01-02T00:00:00Z'),
  updatedAt: new Date('2027-01-02T00:00:00Z'),
};

/**
 * Builder `select` yang mengembalikan baris per panggilan sesuai urutan.
 * Mendukung rantai `from().leftJoin().where().limit(1)` (findOne),
 * `from().innerJoin().leftJoin().where().orderBy()` (studentsOf), dan
 * `from().where()` yang langsung di-`await` (assertStudents lewat `inArray`).
 *
 * Builder-nya *thenable*: `await builder` (tanpa terminal) resolve ke baris
 * kelompok ini, sama seperti builder Drizzle yang bisa di-await langsung.
 */
function selectSequence(...hasil: unknown[][]) {
  const sisa = [...hasil];
  return jest.fn(() => {
    const rows = sisa.shift() ?? [];
    // Builder sengaja `any`-ish: ia meniru API Drizzle yang berantai dan
    // *thenable*, yang tidak bisa dinyatakan persis dengan tipe Mock.
    const builder: Record<string, unknown> = {
      from: () => builder,
      innerJoin: () => builder,
      leftJoin: () => builder,
      where: () => builder,
      orderBy: () => Promise.resolve(rows),
      limit: () => Promise.resolve(rows),
      then: (resolve: (value: unknown[]) => void) => resolve(rows),
    };
    return builder;
  });
}

/**
 * Database palsu untuk tes keanggotaan kelas: `select` mengembalikan baris
 * sesuai urutan, `insert` mencatat nilai dan mengembalikan baris seolah
 * `ON CONFLICT DO NOTHING` (hanya baris yang belum terdaftar), `delete`
 * mengembalikan baris `returning` yang diberikan.
 */
function mockDb(...selectResults: unknown[][]): {
  db: Record<string, jest.Mock>;
  insertReturning: jest.Mock;
  deleteReturning: jest.Mock;
} {
  const insertReturning = jest.fn().mockResolvedValue([]);
  const insertOnConflict = jest.fn().mockReturnValue({
    returning: insertReturning,
  });
  const insertValues = jest.fn().mockReturnValue({
    onConflictDoNothing: insertOnConflict,
  });
  const deleteReturning = jest.fn().mockResolvedValue([]);
  const deleteWhere = jest.fn().mockReturnValue({ returning: deleteReturning });
  return {
    db: {
      select: selectSequence(...selectResults),
      insert: jest.fn().mockReturnValue({ values: insertValues }),
      delete: jest.fn().mockReturnValue({ where: deleteWhere }),
    },
    insertReturning,
    deleteReturning,
  };
}

describe('ClassesService.listStudents — peserta terdaftar di kelas (#43)', () => {
  it('mengembalikan peserta terdaftar beserta profilnya; profil yang tidak cocok ditandai levelMismatch', async () => {
    const { db } = mockDb(
      // findOne membaca kelas.
      [{ class: kelasSma12, teacherName: 'Budi Santoso' }],
      // studentsOf membaca keanggotaan + users + profil (LEFT JOIN).
      [
        {
          studentId: SISWA_ID,
          fullname: 'Ani',
          email: 'ani@example.test',
          level: 'SMA',
          grade: '12',
          enrolledAt: new Date('2027-01-02T01:00:00Z'),
        },
        {
          studentId: SISWA_LAIN_ID,
          fullname: 'Budi',
          email: 'budi@example.test',
          level: 'SMP',
          grade: '9',
          enrolledAt: new Date('2027-01-02T02:00:00Z'),
        },
      ],
    );
    const service = new ClassesService(db as unknown as DrizzleDB);

    const rows = await service.listStudents(KELAS_ID);

    expect(rows).toEqual([
      {
        studentId: SISWA_ID,
        fullname: 'Ani',
        email: 'ani@example.test',
        level: 'SMA',
        grade: '12',
        levelMismatch: false,
        enrolledAt: new Date('2027-01-02T01:00:00Z'),
      },
      {
        studentId: SISWA_LAIN_ID,
        fullname: 'Budi',
        email: 'budi@example.test',
        level: 'SMP',
        grade: '9',
        levelMismatch: true,
        enrolledAt: new Date('2027-01-02T02:00:00Z'),
      },
    ]);
  });

  it('peserta tanpa profil tetap muncul dengan level/grade null dan tidak ditandai mismatch', async () => {
    const { db } = mockDb(
      [{ class: kelasSma12, teacherName: null }],
      [
        {
          studentId: SISWA_ID,
          fullname: 'Ani',
          email: 'ani@example.test',
          level: null,
          grade: null,
          enrolledAt: new Date('2027-01-02T01:00:00Z'),
        },
      ],
    );
    const service = new ClassesService(db as unknown as DrizzleDB);

    const rows = await service.listStudents(KELAS_ID);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      level: null,
      grade: null,
      // Tanpa profil bukan berarti tidak cocok: peserta tetap anggota sah,
      // jenjangnya belum diketahui.
      levelMismatch: false,
    });
  });

  it('404 untuk kelas yang tidak ada, tanpa membaca keanggotaan', async () => {
    const { db } = mockDb([]);
    const service = new ClassesService(db as unknown as DrizzleDB);

    await expect(service.listStudents(KELAS_ID)).rejects.toThrow(
      NotFoundException,
    );
    // Hanya satu SELECT (findOne) — tidak ada query sebelum kelas diketahui ada.
    expect(db.select).toHaveBeenCalledTimes(1);
  });
});

describe('ClassesService.enrollStudents — pendaftaran eksplisit (#43)', () => {
  it('mendaftarkan peserta dan mengembalikan added/skipped/data', async () => {
    const { db, insertReturning } = mockDb(
      // findOne → kelas ada.
      [{ class: kelasSma12, teacherName: 'Budi Santoso' }],
      // assertStudents → akun peserta.
      [{ id: SISWA_ID, role: 'student' }],
      // studentsOf → daftar setelah pendaftaran.
      [
        {
          studentId: SISWA_ID,
          fullname: 'Ani',
          email: 'ani@example.test',
          level: 'SMA',
          grade: '12',
          enrolledAt: new Date('2027-01-02T01:00:00Z'),
        },
      ],
    );
    // Peserta baru ditulis; `ON CONFLICT DO NOTHING` mengembalikan baris baru.
    insertReturning.mockResolvedValue([{ studentId: SISWA_ID }]);
    const service = new ClassesService(db as unknown as DrizzleDB);

    const result = await service.enrollStudents(KELAS_ID, [SISWA_ID], ADMIN_ID);

    expect(result).toMatchObject({
      message: 'Peserta berhasil didaftarkan',
      added: [SISWA_ID],
      skipped: [],
    });
    expect(result.data).toEqual([
      expect.objectContaining({ studentId: SISWA_ID, fullname: 'Ani' }),
    ]);
    // Baris ditulis ke `class_enrollments` dengan admin pencatat, idempoten.
    expect(db.insert).toHaveBeenCalled();
    const insertedValues = (
      (db.insert as jest.Mock).mock.results[0] as {
        value: { values: jest.Mock };
      }
    ).value.values.mock.calls[0][0];
    expect(insertedValues).toEqual([
      { classId: KELAS_ID, studentId: SISWA_ID, enrolledBy: ADMIN_ID },
    ]);
  });

  it('idempoten: peserta yang sudah terdaftar dihitung skipped, bukan 409', async () => {
    const { db, insertReturning } = mockDb(
      [{ class: kelasSma12, teacherName: null }],
      [
        { id: SISWA_ID, role: 'student' },
        { id: SISWA_LAIN_ID, role: 'student' },
      ],
      // studentsOf → keduanya sudah tercatat.
      [
        {
          studentId: SISWA_ID,
          fullname: 'Ani',
          email: 'ani@example.test',
          level: 'SMA',
          grade: '12',
          enrolledAt: new Date('2027-01-02T01:00:00Z'),
        },
      ],
    );
    // SISWA_ID sudah terdaftar → `ON CONFLICT DO NOTHING` tidak mengembalikan
    // baris; hanya SISWA_LAIN_ID yang baru ditulis.
    insertReturning.mockResolvedValue([{ studentId: SISWA_LAIN_ID }]);
    const service = new ClassesService(db as unknown as DrizzleDB);

    const result = await service.enrollStudents(
      KELAS_ID,
      [SISWA_ID, SISWA_LAIN_ID],
      GURU_ID,
    );

    expect(result.added).toEqual([SISWA_LAIN_ID]);
    expect(result.skipped).toEqual([SISWA_ID]);
  });

  it('id berulang dalam satu array dihitung sekali', async () => {
    const { db, insertReturning } = mockDb(
      [{ class: kelasSma12, teacherName: null }],
      [{ id: SISWA_ID, role: 'student' }],
      [],
    );
    insertReturning.mockResolvedValue([{ studentId: SISWA_ID }]);
    const service = new ClassesService(db as unknown as DrizzleDB);

    const result = await service.enrollStudents(
      KELAS_ID,
      [SISWA_ID, SISWA_ID, ` ${SISWA_ID} `],
      GURU_ID,
    );

    expect(result.added).toEqual([SISWA_ID]);
    expect(result.skipped).toEqual([]);
    const insertedValues = (
      (db.insert as jest.Mock).mock.results[0] as {
        value: { values: jest.Mock };
      }
    ).value.values.mock.calls[0][0];
    expect(insertedValues).toHaveLength(1);
  });

  it('menolak akun yang bukan peserta (pengajar/admin) dengan 400 tanpa menulis apa pun', async () => {
    for (const role of ['teacher', 'admin']) {
      // Dua panggilan di bawah masing-masing butuh satu baris akun.
      const { db } = mockDb(
        [{ class: kelasSma12, teacherName: null }],
        [{ id: GURU_ID, role }],
        [{ class: kelasSma12, teacherName: null }],
        [{ id: GURU_ID, role }],
      );
      const service = new ClassesService(db as unknown as DrizzleDB);

      await expect(
        service.enrollStudents(KELAS_ID, [GURU_ID], ADMIN_ID),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.enrollStudents(KELAS_ID, [GURU_ID], ADMIN_ID),
      ).rejects.toThrow('Akun yang dipilih bukan peserta.');
      expect(db.insert).not.toHaveBeenCalled();
    }
  });

  it('menolak id peserta yang tidak menunjuk akun mana pun dengan 404', async () => {
    const { db } = mockDb([{ class: kelasSma12, teacherName: null }], []);
    const service = new ClassesService(db as unknown as DrizzleDB);

    await expect(
      service.enrollStudents(KELAS_ID, [SISWA_ID], ADMIN_ID),
    ).rejects.toThrow(NotFoundException);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('404 untuk kelas yang tidak ada', async () => {
    const { db } = mockDb([]);
    const service = new ClassesService(db as unknown as DrizzleDB);

    await expect(
      service.enrollStudents(KELAS_ID, [SISWA_ID], ADMIN_ID),
    ).rejects.toThrow(NotFoundException);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('menolak array kosong dan id bukan uuid dengan 400 (validasi di layanan)', async () => {
    const { db } = mockDb();
    const service = new ClassesService(db as unknown as DrizzleDB);

    await expect(
      service.enrollStudents(KELAS_ID, [], ADMIN_ID),
    ).rejects.toThrow('Pilih minimal satu peserta.');
    await expect(
      service.enrollStudents(KELAS_ID, ['siswa-demo'], ADMIN_ID),
    ).rejects.toThrow('ID peserta tidak valid.');
    // Elemen bukan string dari pemanggil langsung juga 400, bukan TypeError.
    await expect(
      service.enrollStudents(KELAS_ID, [null as never], ADMIN_ID),
    ).rejects.toThrow('ID peserta tidak valid.');
    expect(db.select).not.toHaveBeenCalled();
  });

  it('tidak mencocokkan jenjang/tingkat profil peserta dengan kelas — pendaftaran tetap diterima', async () => {
    // assertStudents hanya membaca peran akun, bukan profilnya; peserta SMP 9
    // ke kelas SMA 12 tetap didaftarkan (ADR-0004: keputusan admin, bukan
    // perbandingan jenjang). Ketidakcocokan baru terlihat sebagai
    // `levelMismatch` di daftar peserta.
    const { db, insertReturning } = mockDb(
      [{ class: kelasSma12, teacherName: null }],
      [{ id: SISWA_ID, role: 'student' }],
      [
        {
          studentId: SISWA_ID,
          fullname: 'Ani',
          email: 'ani@example.test',
          level: 'SMP',
          grade: '9',
          enrolledAt: new Date('2027-01-02T01:00:00Z'),
        },
      ],
    );
    insertReturning.mockResolvedValue([{ studentId: SISWA_ID }]);
    const service = new ClassesService(db as unknown as DrizzleDB);

    const result = await service.enrollStudents(KELAS_ID, [SISWA_ID], ADMIN_ID);

    expect(result.added).toEqual([SISWA_ID]);
    expect(result.data).toEqual([
      expect.objectContaining({
        studentId: SISWA_ID,
        level: 'SMP',
        levelMismatch: true,
      }),
    ]);
  });
});

describe('ClassesService.removeStudent — melepas peserta dari kelas (#43)', () => {
  it('menghapus keanggotaan dan mengembalikan { message, data }', async () => {
    const { db, deleteReturning } = mockDb([
      { class: kelasSma12, teacherName: 'Budi Santoso' },
    ]);
    deleteReturning.mockResolvedValue([
      {
        classId: KELAS_ID,
        studentId: SISWA_ID,
        enrolledAt: new Date('2027-01-02T01:00:00Z'),
      },
    ]);
    const service = new ClassesService(db as unknown as DrizzleDB);

    const result = await service.removeStudent(KELAS_ID, SISWA_ID);

    expect(db.delete).toHaveBeenCalled();
    expect(result).toEqual({
      message: 'Peserta berhasil dilepas dari kelas',
      data: {
        classId: KELAS_ID,
        studentId: SISWA_ID,
        enrolledAt: new Date('2027-01-02T01:00:00Z'),
      },
    });
  });

  it('404 bila keanggotaan tidak ada (peserta bukan anggota kelas ini)', async () => {
    const { db } = mockDb([{ class: kelasSma12, teacherName: null }]);
    // `returning` kosong = baris tidak ditemukan untuk dihapus.
    const service = new ClassesService(db as unknown as DrizzleDB);

    await expect(service.removeStudent(KELAS_ID, SISWA_ID)).rejects.toThrow(
      'Peserta tidak terdaftar di kelas ini.',
    );
  });

  it('404 untuk kelas yang tidak ada, tanpa menghapus keanggotaan', async () => {
    const { db } = mockDb([]);
    const service = new ClassesService(db as unknown as DrizzleDB);

    await expect(service.removeStudent(KELAS_ID, SISWA_ID)).rejects.toThrow(
      NotFoundException,
    );
    expect(db.delete).not.toHaveBeenCalled();
  });
});
