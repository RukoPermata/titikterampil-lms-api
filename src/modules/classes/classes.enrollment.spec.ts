import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DrizzleDB } from '../../database/database.module';
import { createMockDb } from '../../../test-support/db-mock';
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

const kelasAda = () => ({ class: kelasSma12, teacherName: null });
const profilSiswa = (overrides: Record<string, unknown> = {}) => ({
  studentId: SISWA_ID,
  fullname: 'Ani',
  email: 'ani@example.test',
  level: 'SMA',
  grade: '12',
  enrolledAt: new Date('2027-01-02T01:00:00Z'),
  ...overrides,
});

const buat = (...hasil: unknown[][]) => {
  const mock = createMockDb(hasil);
  return {
    db: mock.db,
    service: new ClassesService(mock.db as unknown as DrizzleDB),
    insertReturning: mock.insertReturning,
    deleteReturning: mock.deleteReturning,
  };
};

describe('ClassesService.listStudents — peserta terdaftar di kelas (#43)', () => {
  it('mengembalikan peserta terdaftar beserta profilnya; profil yang tidak cocok ditandai levelMismatch', async () => {
    const { service } = buat(
      // findOne membaca kelas.
      [{ class: kelasSma12, teacherName: 'Budi Santoso' }],
      // studentsOf membaca keanggotaan + users + profil (LEFT JOIN).
      [
        profilSiswa(),
        profilSiswa({
          studentId: SISWA_LAIN_ID,
          fullname: 'Budi',
          email: 'budi@example.test',
          level: 'SMP',
          grade: '9',
          enrolledAt: new Date('2027-01-02T02:00:00Z'),
        }),
      ],
    );

    const rows = await service.listStudents(KELAS_ID);

    expect(rows).toMatchObject([
      { studentId: SISWA_ID, fullname: 'Ani', levelMismatch: false },
      { studentId: SISWA_LAIN_ID, fullname: 'Budi', level: 'SMP', levelMismatch: true },
    ]);
  });

  it('peserta tanpa profil tetap muncul dengan level/grade null dan tidak ditandai mismatch', async () => {
    const { service } = buat(
      [kelasAda()],
      [profilSiswa({ level: null, grade: null })],
    );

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

  it('404 untuk kelas yang tidak ada', async () => {
    const { service } = buat();

    await expect(service.listStudents(KELAS_ID)).rejects.toThrow(NotFoundException);
  });
});

describe('ClassesService.enrollStudents — pendaftaran eksplisit (#43)', () => {
  it('mendaftarkan peserta dan mengembalikan added/skipped/data', async () => {
    const { service, insertReturning } = buat(
      // findOne → kelas ada; assertStudents → akun peserta; studentsOf → daftar.
      [{ class: kelasSma12, teacherName: 'Budi Santoso' }],
      [{ id: SISWA_ID, role: 'student' }],
      [profilSiswa()],
    );
    // Peserta baru ditulis; `ON CONFLICT DO NOTHING` mengembalikan baris baru.
    insertReturning.mockResolvedValue([{ studentId: SISWA_ID }]);

    const result = await service.enrollStudents(KELAS_ID, [SISWA_ID], ADMIN_ID);

    expect(result).toMatchObject({
      message: 'Peserta berhasil didaftarkan',
      added: [SISWA_ID],
      skipped: [],
    });
    expect(result.data).toEqual([
      expect.objectContaining({ studentId: SISWA_ID, fullname: 'Ani' }),
    ]);
  });

  it('idempoten: peserta yang sudah terdaftar dihitung skipped, bukan 409', async () => {
    const { service, insertReturning } = buat(
      [kelasAda()],
      [
        { id: SISWA_ID, role: 'student' },
        { id: SISWA_LAIN_ID, role: 'student' },
      ],
      [profilSiswa()],
    );
    // SISWA_ID sudah terdaftar → `ON CONFLICT DO NOTHING` tidak mengembalikan
    // baris; hanya SISWA_LAIN_ID yang baru ditulis.
    insertReturning.mockResolvedValue([{ studentId: SISWA_LAIN_ID }]);

    const result = await service.enrollStudents(
      KELAS_ID,
      [SISWA_ID, SISWA_LAIN_ID],
      GURU_ID,
    );

    expect(result.added).toEqual([SISWA_LAIN_ID]);
    expect(result.skipped).toEqual([SISWA_ID]);
  });

  it('id berulang dalam satu array dihitung sekali', async () => {
    const { service, insertReturning } = buat(
      [kelasAda()],
      [{ id: SISWA_ID, role: 'student' }],
      [],
    );
    insertReturning.mockResolvedValue([{ studentId: SISWA_ID }]);

    const result = await service.enrollStudents(
      KELAS_ID,
      [SISWA_ID, SISWA_ID, ` ${SISWA_ID} `],
      GURU_ID,
    );

    expect(result.added).toEqual([SISWA_ID]);
    expect(result.skipped).toEqual([]);
  });

  it('menolak akun yang bukan peserta (pengajar/admin) dengan 400 tanpa menulis apa pun', async () => {
    for (const role of ['teacher', 'admin']) {
      const { db, service } = buat([kelasAda()], [{ id: GURU_ID, role }]);

      const err = await service
        .enrollStudents(KELAS_ID, [GURU_ID], ADMIN_ID)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as Error).message).toBe('Akun yang dipilih bukan peserta.');
      expect(db.insert).not.toHaveBeenCalled();
    }
  });

  it('404 untuk kelas atau id peserta yang tidak ada, tanpa menulis', async () => {
    const kasus404: unknown[][][] = [[], [[kelasAda()], []]];
    for (const hasil of kasus404) {
      const { db, service } = buat(...hasil);

      await expect(
        service.enrollStudents(KELAS_ID, [SISWA_ID], ADMIN_ID),
      ).rejects.toThrow(NotFoundException);
      expect(db.insert).not.toHaveBeenCalled();
    }
  });

  it('menolak array kosong dan id bukan uuid dengan 400 (validasi di layanan)', async () => {
    const { db, service } = buat();

    await expect(service.enrollStudents(KELAS_ID, [], ADMIN_ID)).rejects.toThrow(
      'Pilih minimal satu peserta.',
    );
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
    const { service, insertReturning } = buat(
      [kelasAda()],
      [{ id: SISWA_ID, role: 'student' }],
      [profilSiswa({ level: 'SMP', grade: '9' })],
    );
    insertReturning.mockResolvedValue([{ studentId: SISWA_ID }]);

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
  const keanggotaan = {
    classId: KELAS_ID,
    studentId: SISWA_ID,
    enrolledAt: new Date('2027-01-02T01:00:00Z'),
  };

  it('menghapus keanggotaan dan mengembalikan { message, data }', async () => {
    const { service, deleteReturning } = buat([
      { class: kelasSma12, teacherName: 'Budi Santoso' },
    ]);
    deleteReturning.mockResolvedValue([keanggotaan]);

    const result = await service.removeStudent(KELAS_ID, SISWA_ID);

    expect(result).toEqual({
      message: 'Peserta berhasil dilepas dari kelas',
      data: keanggotaan,
    });
  });

  it('404 bila keanggotaan tidak ada (peserta bukan anggota kelas ini)', async () => {
    // `returning` kosong = baris tidak ditemukan untuk dihapus.
    const { service } = buat([kelasAda()]);

    await expect(service.removeStudent(KELAS_ID, SISWA_ID)).rejects.toThrow(
      'Peserta tidak terdaftar di kelas ini.',
    );
  });

  it('404 untuk kelas yang tidak ada, tanpa menghapus keanggotaan', async () => {
    const { db, service } = buat();

    await expect(service.removeStudent(KELAS_ID, SISWA_ID)).rejects.toThrow(
      NotFoundException,
    );
    expect(db.delete).not.toHaveBeenCalled();
  });
});
