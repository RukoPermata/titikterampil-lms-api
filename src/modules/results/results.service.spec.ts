import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { DrizzleDB } from '../../database/database.module';
import { selectSequence } from '../../../test-support/db-mock';
import { ClassesService } from '../classes/classes.service';
import { ResultsService } from './results.service';

const KELAS_ID = '11111111-1111-4111-8111-111111111111';
const GURU_ID = '22222222-2222-4222-8222-222222222222';
const GURU_LAIN_ID = '66666666-6666-4666-8666-666666666666';
const ADMIN_ID = '55555555-5555-4555-8555-555555555555';
const SISWA_A_ID = '33333333-3333-4333-8333-333333333333';
const SISWA_B_ID = '44444444-4444-4444-8444-444444444444';
const TUGAS_1_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const TUGAS_2_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';

const GURU = { id: GURU_ID, role: 'teacher' } as const;
const GURU_LAIN = { id: GURU_LAIN_ID, role: 'teacher' } as const;
const ADMIN = { id: ADMIN_ID, role: 'admin' } as const;
const SISWA = { id: SISWA_A_ID, role: 'student' } as const;

const kelasSma12 = {
  id: KELAS_ID,
  title: 'Matematika Persiapan Kelas 12',
  level: 'SMA',
  grade: '12',
  teacherId: GURU_ID,
  teacherName: 'Bu Dewi',
  createdAt: new Date('2027-01-02T00:00:00Z'),
  updatedAt: new Date('2027-01-02T00:00:00Z'),
};

const siswa = (studentId: string, fullname: string, email: string) => ({
  studentId,
  fullname,
  email,
  level: 'SMA',
  grade: '12',
  levelMismatch: false,
  enrolledAt: new Date('2027-01-02T00:00:00Z'),
});
const siswaA = siswa(SISWA_A_ID, 'Ani', 'ani@example.test');
const siswaB = siswa(SISWA_B_ID, 'Budi', 'budi@example.test');

const tugas1 = {
  id: TUGAS_1_ID,
  title: 'Latihan persamaan linear',
  dueAt: new Date('2027-01-03T23:59:00Z'),
};
const tugas2 = { id: TUGAS_2_ID, title: 'Latihan fungsi kuadrat', dueAt: null };

/** Pengumpulan; `score: null` berarti belum dinilai. */
const kumpul = (
  assignmentId: string,
  studentId: string,
  score: number | null,
  submittedAt: string,
) => ({
  assignmentId,
  studentId,
  score,
  gradedAt: score === null ? null : new Date('2027-01-04T00:00:00Z'),
  submittedAt: new Date(submittedAt),
});
const kumpulAniT1 = kumpul(TUGAS_1_ID, SISWA_A_ID, 80, '2027-01-03T10:00:00Z');
const kumpulAniT2 = kumpul(TUGAS_2_ID, SISWA_A_ID, null, '2027-01-05T10:00:00Z');
// Nilai 0 sah (bukan belum dinilai).
const kumpulBudiT1 = kumpul(TUGAS_1_ID, SISWA_B_ID, 0, '2027-01-03T11:00:00Z');

/** `ClassesService` palsu + db `select` sequence untuk `ResultsService`. */
function serviceWith(
  dbResults: unknown[][],
  options: { kelas?: typeof kelasSma12 | null; students?: unknown[]; findAll?: unknown[] } = {},
) {
  const kelas = options.kelas === undefined ? kelasSma12 : options.kelas;
  const classes = {
    findOne: jest.fn(async (id: string) => {
      if (!kelas || kelas.id !== id) {
        throw new NotFoundException(`Kelas dengan ID ${id} tidak ditemukan.`);
      }
      return kelas;
    }),
    listStudents: jest.fn(async () => options.students ?? [siswaA, siswaB]),
    findAll: jest.fn(async () => options.findAll ?? [kelasSma12]),
  };
  const db = { select: selectSequence(dbResults).select };
  const service = new ResultsService(
    db as unknown as DrizzleDB,
    classes as unknown as ClassesService,
  );
  return { service, classes, db };
}

describe('ResultsService.listTeacherClasses — kelas yang diajar (#47)', () => {
  it('pengajar menerima kelasnya; admin menerima semua kelas', async () => {
    const { service } = serviceWith([]);
    expect(await service.listTeacherClasses(GURU)).toEqual([kelasSma12]);
    expect(await service.listTeacherClasses(ADMIN)).toEqual([kelasSma12]);
  });

  it('peserta ditolak 403 sebelum membaca kelas', async () => {
    const { service, classes } = serviceWith([]);
    await expect(service.listTeacherClasses(SISWA)).rejects.toThrow(ForbiddenException);
    expect(classes.findAll).not.toHaveBeenCalled();
  });
});

describe('ResultsService.classResults — rekap hasil kelas (#47)', () => {
  it('menyusun rekap tiap peserta: status per tugas, rata-rata nilai dinilai, tryout; ringkasan konsisten', async () => {
    const { service } = serviceWith([
      [tugas1, tugas2],
      [kumpulAniT1, kumpulAniT2, kumpulBudiT1],
      [{ studentId: SISWA_A_ID, submittedAttempts: 2, bestScore: 88 }],
    ]);

    const rekap = await service.classResults(KELAS_ID, GURU);

    expect(rekap.class).toEqual(kelasSma12);
    expect(rekap.assignments).toMatchObject([
      {
        assignmentId: TUGAS_1_ID,
        title: tugas1.title,
        dueAt: tugas1.dueAt,
        submittedCount: 2,
        gradedCount: 2,
        averageScore: 40,
      },
      {
        assignmentId: TUGAS_2_ID,
        title: tugas2.title,
        dueAt: null,
        submittedCount: 1,
        gradedCount: 0,
        averageScore: null,
      },
    ]);
    expect(rekap.summary).toEqual({
      studentCount: 2,
      assignmentCount: 2,
      submittedCount: 3,
      gradedCount: 2,
      averageScore: 40,
    });

    const [ani, budi] = rekap.students;
    expect(ani).toMatchObject({
      studentId: SISWA_A_ID,
      fullname: 'Ani',
      submittedCount: 2,
      gradedCount: 1,
      // Rata-rata hanya dari yang sudah dinilai (nilai 80), bukan 80/2.
      averageScore: 80,
      tryouts: { submittedAttempts: 2, bestScore: 88 },
    });
    expect(ani.assignments.map((item) => item.status)).toEqual(['dinilai', 'belum_dinilai']);
    expect(ani.assignments[0]).toMatchObject({
      assignmentId: TUGAS_1_ID,
      submitted: true,
      submittedAt: kumpulAniT1.submittedAt,
      score: 80,
      gradedAt: kumpulAniT1.gradedAt,
    });
    // Nilai 0 sah dan tetap `dinilai`; tryout tidak ada → 0 / null, bukan null semua.
    expect(budi).toMatchObject({
      submittedCount: 1,
      gradedCount: 1,
      averageScore: 0,
      tryouts: { submittedAttempts: 0, bestScore: null },
    });
    expect(budi.assignments.map((item) => item.status)).toEqual([
      'dinilai',
      'belum_mengumpulkan',
    ]);
    expect(budi.assignments[1]).toMatchObject({
      submitted: false,
      submittedAt: null,
      score: null,
      gradedAt: null,
    });
  });

  it('kelas tanpa tugas/tanpa peserta mengembalikan struktur kosong dengan ringkasan nol', async () => {
    const { service } = serviceWith([[], []], { students: [] });
    const rekap = await service.classResults(KELAS_ID, GURU);
    expect(rekap.assignments).toEqual([]);
    expect(rekap.students).toEqual([]);
    expect(rekap.summary).toEqual({
      studentCount: 0,
      assignmentCount: 0,
      submittedCount: 0,
      gradedCount: 0,
      averageScore: null,
    });

    // Kelas bertugas tetapi belum ada peserta: tiap tugas tetap punya ringkasan
    // (0 pengumpulan, rata-rata null), tanpa query pengumpulan/tryout.
    const { service: tanpaPeserta } = serviceWith([[tugas1, tugas2]], { students: [] });
    const kosong = await tanpaPeserta.classResults(KELAS_ID, GURU);
    expect(kosong.students).toEqual([]);
    expect(kosong.assignments.map((item) => [item.submittedCount, item.averageScore])).toEqual([
      [0, null],
      [0, null],
    ]);
  });

  it('pengajar kelas lain dan peserta ditolak 403; kelas tidak ada 404; admin boleh', async () => {
    const { service, db } = serviceWith([[], [], []]);

    await expect(service.classResults(KELAS_ID, GURU_LAIN)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.classResults(KELAS_ID, SISWA)).rejects.toThrow(ForbiddenException);
    // Tidak ada SELECT yang berjalan bila akses ditolak (kelas dibaca lewat
    // `ClassesService` palsu, bukan database).
    expect(db.select).not.toHaveBeenCalled();
    await expect(service.classResults(KELAS_ID, ADMIN)).resolves.toBeDefined();

    const { service: hilang } = serviceWith([], { kelas: null });
    await expect(hilang.classResults(KELAS_ID, GURU)).rejects.toThrow(NotFoundException);
  });
});

describe('ResultsService.classMonitoring — siapa yang belum mengumpulkan (#47)', () => {
  it('per tugas: daftar peserta yang belum mengumpulkan; per peserta: tugas yang terlewat', async () => {
    const { service } = serviceWith([
      [tugas1, tugas2],
      [kumpulAniT1, kumpulAniT2, kumpulBudiT1],
      [],
    ]);

    const monitoring = await service.classMonitoring(KELAS_ID, GURU);

    expect(monitoring.class).toEqual(kelasSma12);
    expect(monitoring.assignments).toMatchObject([
      { assignmentId: TUGAS_1_ID, dueAt: tugas1.dueAt, submittedCount: 2, notSubmitted: [] },
      {
        assignmentId: TUGAS_2_ID,
        dueAt: null,
        submittedCount: 1,
        notSubmitted: [{ studentId: SISWA_B_ID, fullname: 'Budi', email: 'budi@example.test' }],
      },
    ]);
    expect(monitoring.students).toMatchObject([
      { studentId: SISWA_A_ID, fullname: 'Ani', missingAssignmentIds: [], fullySubmitted: true },
      {
        studentId: SISWA_B_ID,
        fullname: 'Budi',
        missingAssignmentIds: [TUGAS_2_ID],
        fullySubmitted: false,
      },
    ]);
  });

  it('pengajar kelas lain ditolak 403; kelas tidak ada 404', async () => {
    const { service } = serviceWith([]);
    await expect(service.classMonitoring(KELAS_ID, GURU_LAIN)).rejects.toThrow(
      ForbiddenException,
    );

    const { service: hilang } = serviceWith([], { kelas: null });
    await expect(hilang.classMonitoring(KELAS_ID, GURU)).rejects.toThrow(NotFoundException);
  });
});
