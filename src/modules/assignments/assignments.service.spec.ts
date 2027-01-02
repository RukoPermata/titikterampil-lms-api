import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { DrizzleDB } from '../../database/database.module';
import { createMockDb } from '../../../test-support/db-mock';
import {
  ANSWER_MESSAGE,
  ASSIGNMENT_DUE_AT_MESSAGE,
  ASSIGNMENT_INSTRUCTIONS_MESSAGE,
  ASSIGNMENT_TITLE_MESSAGE,
  FEEDBACK_MESSAGE,
  GRADE_SCORE_MESSAGE,
  GRADED_FILTER_MESSAGE,
  PAST_DUE_MESSAGE,
  isPastDue,
  parseDueAt,
  parseGradedFilter,
  resolveAnswer,
  resolveFeedback,
  resolveGradeScore,
} from './assignment-rules';
import { AssignmentsService } from './assignments.service';

const KELAS_ID = '11111111-1111-4111-8111-111111111111';
const TUGAS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SUB_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const GURU_ID = '22222222-2222-4222-8222-222222222222';
const GURU_LAIN_ID = '66666666-6666-4666-8666-666666666666';
const SISWA_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = '55555555-5555-4555-8555-555555555555';

const GURU = { id: GURU_ID, role: 'teacher' } as const;
const GURU_LAIN = { id: GURU_LAIN_ID, role: 'teacher' } as const;
const ADMIN = { id: ADMIN_ID, role: 'admin' } as const;
const SISWA = { id: SISWA_ID, role: 'student' } as const;

const SEKARANG = new Date('2027-01-02T10:00:00Z');
const BESOK = new Date('2027-01-03T23:59:00Z');
const KEMARIN = new Date('2027-01-01T00:00:00Z');
const LEWAT = new Date('2027-01-04T00:00:00Z');
const DIKUMPULKAN = new Date('2027-01-02T02:00:00Z');
const JAWABAN = 'Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.';
const UMPAN = 'Langkahnya benar; tuliskan alasan tiap langkah.';
const REVISI = 'Cara lain: pindahkan 4 ke kanan lalu bagi dua.';

const kelas = {
  id: KELAS_ID,
  title: 'Matematika Persiapan Kelas 12',
  level: 'SMA',
  grade: '12',
  teacherId: GURU_ID,
};
const kelasTanpaPengajar = { ...kelas, teacherId: null };

const tugasLinear = {
  id: TUGAS_ID,
  classId: KELAS_ID,
  title: 'Latihan persamaan linear',
  instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
  dueAt: BESOK,
  createdBy: GURU_ID,
  createdAt: new Date('2027-01-02T01:00:00Z'),
  updatedAt: new Date('2027-01-02T01:00:00Z'),
};
const tugasTanpaTenggat = { ...tugasLinear, dueAt: null };

const subSiswa = {
  id: SUB_ID,
  assignmentId: TUGAS_ID,
  studentId: SISWA_ID,
  answer: JAWABAN,
  score: null,
  feedback: null,
  gradedAt: null,
  gradedBy: null,
  submittedAt: DIKUMPULKAN,
  updatedAt: DIKUMPULKAN,
};
const subDinilai = {
  ...subSiswa,
  score: 87,
  feedback: UMPAN,
  gradedAt: SEKARANG,
  gradedBy: GURU_ID,
  updatedAt: SEKARANG,
};
const barisSub = (submission: object = subSiswa) => ({
  submission,
  fullname: 'Ani',
  email: 'ani@example.test',
});
const subDengan = (ubah: object) => barisSub({ ...subSiswa, ...ubah });
const subNama = barisSub();
const subDinilaiNama = barisSub(subDinilai);
const TERDAFTAR = [{ id: 'enrollment-1' }];

const mockDb = (...selectResults: unknown[][]) =>
  createMockDb(selectResults, { defaultRow: tugasLinear, repeatLast: true });
const svc = (db: unknown) =>
  new AssignmentsService(db as unknown as DrizzleDB);
const ditolak = (p: Promise<unknown>, e: unknown) =>
  expect(p).rejects.toThrow(e as never);

describe('aturan tugas & pengumpulan (#45, #46)', () => {
  it('tenggat ISO, jawaban, isPastDue, nilai 0-100, feedback, dan filter graded', () => {
    expect(parseDueAt('2027-01-03T23:59:00Z')).toEqual(BESOK);
    expect(parseDueAt('2027-01-04T06:59:00+07:00')).toEqual(BESOK);
    expect(parseDueAt('2027-01-03T23:59Z')).toEqual(
      new Date('2027-01-03T23:59:00Z'),
    );
    expect(parseDueAt('  2027-01-03T23:59:00.000Z  ')).toEqual(BESOK);
    for (const buruk of [
      '2027-01-03', '2027-01-03T23:59:00', '03/01/2027', 'besok',
      '2027-02-30T10:00:00Z', '', null, 7,
    ]) {
      expect(parseDueAt(buruk)).toBeNull();
    }
    expect(resolveAnswer('  x = 3  ')).toBe('x = 3');
    expect(resolveAnswer('x'.repeat(10000))).toHaveLength(10000);
    for (const buruk of ['', '   ', 'x'.repeat(10001), null, 7]) {
      expect(() => resolveAnswer(buruk)).toThrow(ANSWER_MESSAGE);
    }
    expect(isPastDue(null, SEKARANG)).toBe(false);
    expect(isPastDue(BESOK, SEKARANG)).toBe(false);
    expect(isPastDue(KEMARIN, SEKARANG)).toBe(true);
    expect(isPastDue(SEKARANG, SEKARANG)).toBe(false);
  });
});

describe('AssignmentsService.findAll/findOne — baca tugas (#45)', () => {
  it('findAll mengembalikan tugas kelas beserta seluruh field tampilan', async () => {
    const { db } = mockDb([kelas], [tugasLinear, tugasTanpaTenggat]);
    const rows = await svc(db).findAll(KELAS_ID);
    expect(rows).toEqual([
      tugasLinear,
      expect.objectContaining({ dueAt: null }),
    ]);
  });

  it('findAll kelas tanpa tugas → []; kelas tidak ada → 404, bukan daftar kosong', async () => {
    const { db } = mockDb([kelas], []);
    expect(await svc(db).findAll(KELAS_ID)).toEqual([]);
    const { db: dbKosong } = mockDb([]);
    await ditolak(svc(dbKosong).findAll(KELAS_ID), NotFoundException);
  });

  it('findOne mengembalikan tugas yang ada, 404 bila tidak ada', async () => {
    expect(await svc(mockDb([tugasLinear]).db).findOne(TUGAS_ID)).toMatchObject({
      id: TUGAS_ID,
      title: 'Latihan persamaan linear',
      dueAt: BESOK,
    });
    const { db } = mockDb([]);
    await ditolak(
      svc(db).findOne(TUGAS_ID),
      `Tugas dengan ID ${TUGAS_ID} tidak ditemukan.`,
    );
  });
});

describe('AssignmentsService.create — buat tugas kelas (#45)', () => {
  it('membuat tugas dengan tenggat ISO atau tanpa tenggat', async () => {
    const { db } = mockDb([kelas]);
    const view = await svc(db).create(
      KELAS_ID,
      {
        title: '  Latihan persamaan linear  ',
        instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
        dueAt: '2027-01-03T23:59:00Z',
      },
      GURU,
    );
    expect(view).toMatchObject({ id: TUGAS_ID, classId: KELAS_ID });
    for (const dueAt of [undefined, null]) {
      const { db: dbNull } = mockDb([kelas]);
      const dto = {
        title: 'Tugas Tanpa Tenggat',
        instructions: 'Kerjakan latihan.',
        dueAt,
      };
      await expect(svc(dbNull).create(KELAS_ID, dto, GURU)).resolves.toMatchObject(
        { id: TUGAS_ID },
      );
    }
  });

  it('judul di luar 3–255, petunjuk kosong, dan tenggat bukan ISO ditolak 400 tanpa menulis', async () => {
    const { db } = mockDb([kelas]);
    const service = svc(db);
    const dasar = {
      title: 'Latihan persamaan linear',
      instructions: 'Kerjakan latihan.',
    };
    for (const title of ['ab', '   ', 'x'.repeat(256)]) {
      await ditolak(
        service.create(KELAS_ID, { ...dasar, title }, GURU),
        ASSIGNMENT_TITLE_MESSAGE,
      );
    }
    for (const instructions of ['', '   ']) {
      await ditolak(
        service.create(KELAS_ID, { ...dasar, instructions }, GURU),
        ASSIGNMENT_INSTRUCTIONS_MESSAGE,
      );
    }
    for (const dueAt of ['2027-01-03', 'besok', '2027-02-30T10:00:00Z']) {
      await ditolak(
        service.create(KELAS_ID, { ...dasar, dueAt }, GURU),
        ASSIGNMENT_DUE_AT_MESSAGE,
      );
    }
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('pengajar kelas lain 403, admin boleh; kelas tanpa pengajar hanya admin; kelas tidak ada 404 tanpa menulis', async () => {
    const dto = { title: 'Tugas Penjarah', instructions: 'Kerjakan.' };
    const { db } = mockDb([kelas]);
    await ditolak(svc(db).create(KELAS_ID, dto, GURU_LAIN), ForbiddenException);
    expect(db.insert).not.toHaveBeenCalled();

    const { db: dbAdmin } = mockDb([kelas], []);
    await expect(svc(dbAdmin).create(KELAS_ID, dto, ADMIN)).resolves.toMatchObject(
      { id: TUGAS_ID },
    );
    const { db: dbTanpaPengajar } = mockDb([kelasTanpaPengajar]);
    await ditolak(
      svc(dbTanpaPengajar).create(KELAS_ID, dto, GURU),
      ForbiddenException,
    );
    const { db: dbAdminTanpaPengajar } = mockDb([kelasTanpaPengajar], []);
    await expect(
      svc(dbAdminTanpaPengajar).create(KELAS_ID, dto, ADMIN),
    ).resolves.toMatchObject({ id: TUGAS_ID });

    const { db: dbKosong } = mockDb([]);
    await ditolak(
      svc(dbKosong).create(
        KELAS_ID,
        { title: 'Tugas Kelas Hilang', instructions: 'Kerjakan.' },
        GURU,
      ),
      NotFoundException,
    );
    expect(dbKosong.insert).not.toHaveBeenCalled();
  });
});

describe('AssignmentsService.update/remove — PATCH & hapus tugas (#45)', () => {
  it('update mengubah tenggat saja; dueAt null menghapus; tenggat invalid 400 tanpa menulis', async () => {
    const { db } = mockDb([kelas], [tugasLinear]);
    const view = await svc(db).update(
      KELAS_ID,
      TUGAS_ID,
      { dueAt: '2027-01-05T10:00:00+07:00' },
      GURU,
    );
    expect(view).toMatchObject({ id: TUGAS_ID });

    const { db: dbHapus } = mockDb([kelas], [tugasLinear]);
    await expect(
      svc(dbHapus).update(KELAS_ID, TUGAS_ID, { dueAt: null }, GURU),
    ).resolves.toMatchObject({ id: TUGAS_ID });

    const { db: dbInvalid } = mockDb([kelas], [tugasLinear]);
    await ditolak(
      svc(dbInvalid).update(KELAS_ID, TUGAS_ID, { dueAt: '2027-01-05' }, GURU),
      ASSIGNMENT_DUE_AT_MESSAGE,
    );
    expect(dbInvalid.update).not.toHaveBeenCalled();
  });

  it('update pengajar kelas lain 403; tugas bukan milik kelas di URL → 404', async () => {
    const { db } = mockDb([kelas]);
    await ditolak(
      svc(db).update(KELAS_ID, TUGAS_ID, { title: 'Judul Penjarah' }, GURU_LAIN),
      ForbiddenException,
    );
    expect(db.update).not.toHaveBeenCalled();

    const { db: dbKosong } = mockDb([kelas], []);
    await ditolak(
      svc(dbKosong).update(KELAS_ID, TUGAS_ID, { title: 'Judul Baru' }, GURU),
      NotFoundException,
    );
  });

  it('remove menghapus tugas dan mengembalikan { message, data }; pengajar kelas lain 403 tanpa menghapus', async () => {
    const { db } = mockDb([kelas], [tugasLinear]);
    const hasil = await svc(db).remove(KELAS_ID, TUGAS_ID, GURU);
    expect(hasil).toMatchObject({
      message: 'Tugas berhasil dihapus',
      data: { id: TUGAS_ID, classId: KELAS_ID, title: 'Latihan persamaan linear' },
    });

    const { db: dbLain } = mockDb([kelas]);
    await ditolak(
      svc(dbLain).remove(KELAS_ID, TUGAS_ID, GURU_LAIN),
      ForbiddenException,
    );
    expect(dbLain.delete).not.toHaveBeenCalled();
  });
});

describe('AssignmentsService.submit — peserta mengumpulkan jawaban teks (#45)', () => {
  it('peserta terdaftar mengumpulkan: jawaban di-trim, baris ditulis dengan studentId dari sesi', async () => {
    const { db, insertReturning } = mockDb([tugasLinear], TERDAFTAR, [subNama]);
    insertReturning.mockResolvedValue([subSiswa]);
    const view = await svc(db).submit(
      TUGAS_ID,
      `  ${JAWABAN}  `,
      SISWA,
      SEKARANG,
    );
    expect(view).toEqual({
      id: SUB_ID,
      assignmentId: TUGAS_ID,
      studentId: SISWA_ID,
      studentName: 'Ani',
      studentEmail: 'ani@example.test',
      answer: JAWABAN,
      submittedAt: DIKUMPULKAN,
      updatedAt: DIKUMPULKAN,
      // Pengumpulan baru belum dinilai (#46): nilai/umpan balik kosong, bukan 0.
      score: null,
      feedback: null,
      gradedAt: null,
      gradedBy: null,
    });
  });

  it('peserta belum terdaftar 403; pengajar dan admin tidak mengumpulkan (403) tanpa menulis', async () => {
    const { db } = mockDb([tugasLinear], []);
    await ditolak(
      svc(db).submit(TUGAS_ID, 'x = 3', SISWA, SEKARANG),
      'Anda belum terdaftar di kelas ini.',
    );
    expect(db.insert).not.toHaveBeenCalled();
    for (const who of [GURU, ADMIN]) {
      const { db: dbPeran } = mockDb([tugasLinear]);
      await ditolak(
        svc(dbPeran).submit(TUGAS_ID, 'x = 3', who, SEKARANG),
        'Hanya peserta yang dapat mengumpulkan tugas.',
      );
      expect(dbPeran.insert).not.toHaveBeenCalled();
    }
  });

  it('setelah tenggat lewat ditolak 400 tanpa INSERT; tugas tanpa tenggat tetap bisa dikumpulkan', async () => {
    const { db } = mockDb([tugasLinear], TERDAFTAR);
    await ditolak(
      svc(db).submit(TUGAS_ID, 'x = 3', SISWA, LEWAT),
      PAST_DUE_MESSAGE,
    );
    expect(db.insert).not.toHaveBeenCalled();

    const { db: dbTanpaTenggat } = mockDb(
      [tugasTanpaTenggat],
      TERDAFTAR,
      [subNama],
    );
    await expect(
      svc(dbTanpaTenggat).submit(
        TUGAS_ID,
        'x = 3',
        SISWA,
        new Date('2099-01-01T00:00:00Z'),
      ),
    ).resolves.toMatchObject({ id: SUB_ID });
  });

  it('POST kedua untuk tugas yang sama ditolak 409 (satu pengumpulan per tugas)', async () => {
    const { db, insertReturning } = mockDb([tugasLinear], TERDAFTAR);
    insertReturning.mockResolvedValue([]);
    await ditolak(
      svc(db).submit(TUGAS_ID, 'x = 3', SISWA, SEKARANG),
      ConflictException,
    );
  });

  it('jawaban kosong ditolak 400 tanpa INSERT dan tugas yang tidak ada 404', async () => {
    const { db } = mockDb([tugasLinear], TERDAFTAR);
    await ditolak(
      svc(db).submit(TUGAS_ID, '   ', SISWA, SEKARANG),
      BadRequestException,
    );
    expect(db.insert).not.toHaveBeenCalled();
    const { db: dbKosong } = mockDb([]);
    await ditolak(
      svc(dbKosong).submit(TUGAS_ID, 'x = 3', SISWA, SEKARANG),
      NotFoundException,
    );
  });
});

describe('AssignmentsService.updateMySubmission — ganti jawaban sebelum tenggat (#45)', () => {
  it('mengganti jawaban pada baris yang sama (submittedAt tetap)', async () => {
    const { db, updateSet, updateReturning } = mockDb(
      [tugasLinear],
      TERDAFTAR,
      [subDengan({ answer: REVISI, updatedAt: new Date('2027-01-02T03:00:00Z') })],
    );
    updateReturning.mockResolvedValue([subSiswa]);
    const view = await svc(db).updateMySubmission(
      TUGAS_ID,
      `  ${REVISI}  `,
      SISWA,
      SEKARANG,
    );
    // `submittedAt` tidak ditimpa — kapan pertama kali dikumpulkan tetap.
    expect(updateSet.mock.calls[0][0]).not.toHaveProperty('submittedAt');
    expect(view).toMatchObject({
      id: SUB_ID,
      answer: REVISI,
      submittedAt: DIKUMPULKAN,
      updatedAt: new Date('2027-01-02T03:00:00Z'),
    });
  });

  it('setelah tenggat lewat ditolak 400 tanpa UPDATE; belum pernah mengumpulkan ditolak 404', async () => {
    const { db, updateWhere } = mockDb([tugasLinear], TERDAFTAR);
    await ditolak(
      svc(db).updateMySubmission(TUGAS_ID, 'Jawaban baru.', SISWA, LEWAT),
      PAST_DUE_MESSAGE,
    );
    expect(updateWhere).not.toHaveBeenCalled();

    const { db: dbBelum, updateReturning } = mockDb([tugasLinear], TERDAFTAR);
    updateReturning.mockResolvedValue([]);
    await ditolak(
      svc(dbBelum).updateMySubmission(TUGAS_ID, 'Jawaban baru.', SISWA, SEKARANG),
      'Belum ada pengumpulan untuk diubah.',
    );
  });

  it('revisi mengosongkan nilai yang sudah ada, tetapi jawaban sama persis tidak menghapus nilai (#46)', async () => {
    const { db } = mockDb(
      [tugasLinear],
      TERDAFTAR,
      [{ answer: subSiswa.answer }],
      [
        subDengan({
          answer: 'Jawaban revisi.',
          score: null,
          feedback: null,
          gradedAt: null,
          gradedBy: null,
        }),
      ],
    );
    const view = await svc(db).updateMySubmission(
      TUGAS_ID,
      'Jawaban revisi.',
      SISWA,
      SEKARANG,
    );
    expect(view).toMatchObject({
      score: null,
      feedback: null,
      gradedAt: null,
      gradedBy: null,
    });

    const { db: dbSama, updateSet } = mockDb(
      [tugasLinear],
      TERDAFTAR,
      [{ answer: subSiswa.answer }],
      [subDengan({ score: 88, feedback: 'Bagus.' })],
    );
    await svc(dbSama).updateMySubmission(TUGAS_ID, subSiswa.answer, SISWA, SEKARANG);
    const set = updateSet.mock.calls[0][0] as Record<string, unknown>;
    expect(set.score).toBeUndefined();
    expect(set.gradedAt).toBeUndefined();
  });
});

describe('AssignmentsService.getMySubmission — pengumpulan sendiri (#45)', () => {
  it('mengembalikan pengumpulan sendiri; null bila belum mengumpulkan', async () => {
    const { db } = mockDb([tugasLinear], TERDAFTAR, [subNama]);
    await expect(svc(db).getMySubmission(TUGAS_ID, SISWA)).resolves.toMatchObject({
      id: SUB_ID,
      studentId: SISWA_ID,
      studentName: 'Ani',
      answer: JAWABAN,
    });
    // Belum mengumpulkan → `null`, bukan 404: keadaan normal halaman tugas.
    const { db: dbBelum } = mockDb([tugasLinear], TERDAFTAR, []);
    expect(await svc(dbBelum).getMySubmission(TUGAS_ID, SISWA)).toBeNull();
  });

  it('peserta belum terdaftar dan pengajar/admin ditolak 403', async () => {
    const { db } = mockDb([tugasLinear], []);
    await ditolak(
      svc(db).getMySubmission(TUGAS_ID, SISWA),
      'Anda belum terdaftar di kelas ini.',
    );
    for (const who of [GURU, ADMIN]) {
      const { db: dbLain } = mockDb([tugasLinear]);
      await ditolak(
        svc(dbLain).getMySubmission(TUGAS_ID, who),
        ForbiddenException,
      );
    }
  });

  it('pengumpulan sudah dinilai mengembalikan score, feedback, gradedAt, gradedBy', async () => {
    const { db } = mockDb([tugasLinear], TERDAFTAR, [subDinilaiNama]);
    await expect(svc(db).getMySubmission(TUGAS_ID, SISWA)).resolves.toMatchObject({
      id: SUB_ID,
      score: 87,
      feedback: UMPAN,
      gradedAt: SEKARANG,
      gradedBy: GURU_ID,
    });
  });
});

describe('AssignmentsService.listSubmissions — pengajar melihat pengumpulan kelasnya (#45)', () => {
  it('pengajar pemilik kelas menerima seluruh pengumpulan tugas, terurut nama', async () => {
    const { db } = mockDb([tugasLinear], [{ teacherId: GURU_ID }], [subNama]);
    const rows = await svc(db).listSubmissions(TUGAS_ID, GURU);
    expect(rows).toEqual([
      {
        id: SUB_ID,
        assignmentId: TUGAS_ID,
        studentId: SISWA_ID,
        studentName: 'Ani',
        studentEmail: 'ani@example.test',
        answer: JAWABAN,
        submittedAt: DIKUMPULKAN,
        updatedAt: DIKUMPULKAN,
        score: null,
        feedback: null,
        gradedAt: null,
        gradedBy: null,
      },
    ]);
  });

  it('pengajar kelas lain 403; peserta 403; admin boleh; tanpa pengajar ditolak; tugas tidak ada 404', async () => {
    const { db } = mockDb([tugasLinear], [{ teacherId: GURU_ID }]);
    await ditolak(
      svc(db).listSubmissions(TUGAS_ID, GURU_LAIN),
      ForbiddenException,
    );
    const { db: dbSiswa } = mockDb([tugasLinear]);
    await ditolak(
      svc(dbSiswa).listSubmissions(TUGAS_ID, SISWA),
      'Hanya pengajar kelas ini yang dapat melihat pengumpulan tugas.',
    );
    // Admin tidak perlu memeriksa kepemilikan kelas.
    const { db: dbAdmin } = mockDb([tugasLinear], [subNama]);
    await expect(svc(dbAdmin).listSubmissions(TUGAS_ID, ADMIN)).resolves.toEqual([
      expect.objectContaining({ id: SUB_ID }),
    ]);
    const { db: dbTanpaGuru } = mockDb([tugasLinear], [{ teacherId: null }]);
    await ditolak(
      svc(dbTanpaGuru).listSubmissions(TUGAS_ID, GURU),
      ForbiddenException,
    );
    const { db: dbKosong } = mockDb([]);
    await ditolak(
      svc(dbKosong).listSubmissions(TUGAS_ID, GURU),
      NotFoundException,
    );
  });
});

describe('aturan penilaian tugas (#46)', () => {
  it('nilai 0-100, feedback trim/maks 2000, dan parseGradedFilter', () => {
    expect(resolveGradeScore(0)).toBe(0);
    expect(resolveGradeScore(100)).toBe(100);
    for (const buruk of [-1, 101, 87.5, '87', null, NaN, Infinity]) {
      expect(() => resolveGradeScore(buruk)).toThrow(GRADE_SCORE_MESSAGE);
    }
    expect(resolveFeedback('  Perbaiki langkah kedua.  ')).toBe(
      'Perbaiki langkah kedua.',
    );
    expect(resolveFeedback('   ')).toBeNull();
    expect(resolveFeedback('x'.repeat(2000))).toHaveLength(2000);
    for (const buruk of ['x'.repeat(2001), undefined, null, 7]) {
      expect(() => resolveFeedback(buruk)).toThrow(FEEDBACK_MESSAGE);
    }
    expect(parseGradedFilter('true')).toBe(true);
    expect(parseGradedFilter('false')).toBe(false);
    expect(parseGradedFilter(undefined)).toBeNull();
    for (const buruk of ['ya', '1', '', 1]) {
      expect(() => parseGradedFilter(buruk)).toThrow(GRADED_FILTER_MESSAGE);
    }
  });
});

describe('AssignmentsService.gradeSubmission — pengajar menilai pengumpulan (#46)', () => {
  it('pengajar pemilik menilai: nilai + umpan balik tersimpan; nilai 0 sah dan umpan balik kosong null; menilai ulang menimpa nilai lama', async () => {
    const { db } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [subDinilaiNama],
    );
    const view = await svc(db).gradeSubmission(
      TUGAS_ID,
      SUB_ID,
      { score: 87, feedback: `  ${UMPAN}  ` },
      GURU,
      SEKARANG,
    );
    expect(view).toMatchObject({
      id: SUB_ID,
      assignmentId: TUGAS_ID,
      studentId: SISWA_ID,
      studentName: 'Ani',
      studentEmail: 'ani@example.test',
      answer: JAWABAN,
      score: 87,
      feedback: UMPAN,
      gradedAt: SEKARANG,
      gradedBy: GURU_ID,
    });

    const { db: dbNol } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [barisSub({ ...subDinilai, score: 0, feedback: null })],
    );
    await expect(
      svc(dbNol).gradeSubmission(
        TUGAS_ID,
        SUB_ID,
        { score: 0, feedback: '   ' },
        GURU,
        SEKARANG,
      ),
    ).resolves.toMatchObject({ score: 0, feedback: null });

    const NANTI = new Date('2027-01-03T08:00:00Z');
    const ulang = {
      ...subDinilai,
      score: 95,
      feedback: 'Sempurna setelah diperbaiki.',
      gradedAt: NANTI,
      updatedAt: NANTI,
    };
    const { db: dbUlang } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [barisSub(ulang)],
    );
    await expect(
      svc(dbUlang).gradeSubmission(
        TUGAS_ID,
        SUB_ID,
        { score: 95, feedback: 'Sempurna setelah diperbaiki.' },
        GURU,
        NANTI,
      ),
    ).resolves.toMatchObject({
      score: 95,
      feedback: 'Sempurna setelah diperbaiki.',
      gradedAt: NANTI,
    });
  });

  it('nilai di luar 0–100 atau umpan balik tidak sah ditolak 400 tanpa UPDATE', async () => {
    for (const score of [-1, 101, 87.5, '87', null, undefined]) {
      const { db } = mockDb([tugasLinear], [{ teacherId: GURU_ID }]);
      await ditolak(
        svc(db).gradeSubmission(
          TUGAS_ID,
          SUB_ID,
          { score, feedback: 'Baik.' },
          GURU,
        ),
        GRADE_SCORE_MESSAGE,
      );
      expect(db.update).not.toHaveBeenCalled();
    }
    for (const feedback of [undefined, null, 7, 'x'.repeat(2001)]) {
      const { db } = mockDb([tugasLinear], [{ teacherId: GURU_ID }]);
      await ditolak(
        svc(db).gradeSubmission(
          TUGAS_ID,
          SUB_ID,
          { score: 80, feedback },
          GURU,
        ),
        FEEDBACK_MESSAGE,
      );
      expect(db.update).not.toHaveBeenCalled();
    }
  });

  it('pengajar kelas lain 403, peserta 403, admin boleh; tugas atau pengumpulan tidak ada → 404', async () => {
    const nilai = { score: 80, feedback: 'Baik.' };
    const { db: dbLain } = mockDb([tugasLinear], [{ teacherId: GURU_ID }]);
    await ditolak(
      svc(dbLain).gradeSubmission(TUGAS_ID, SUB_ID, nilai, GURU_LAIN),
      'Anda bukan pengajar kelas ini; pengumpulan tugas kelas lain tidak dapat menilai.',
    );
    expect(dbLain.update).not.toHaveBeenCalled();

    // Peserta: ditolak sebelum kelasnya dibaca (rute `@Roles('teacher','admin')`).
    const { db: dbSiswa } = mockDb([tugasLinear]);
    await ditolak(
      svc(dbSiswa).gradeSubmission(TUGAS_ID, SUB_ID, nilai, SISWA),
      'Hanya pengajar kelas ini yang dapat menilai',
    );

    // Admin: boleh menilai.
    const { db: dbAdmin } = mockDb([tugasLinear], [subDinilaiNama]);
    await expect(
      svc(dbAdmin).gradeSubmission(TUGAS_ID, SUB_ID, nilai, ADMIN),
    ).resolves.toMatchObject({ id: SUB_ID });

    const { db: dbKosong } = mockDb([]);
    await ditolak(
      svc(dbKosong).gradeSubmission(TUGAS_ID, SUB_ID, nilai, GURU),
      NotFoundException,
    );
    const { db: dbTanpaBaris, updateReturning } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
    );
    updateReturning.mockResolvedValue([]);
    await ditolak(
      svc(dbTanpaBaris).gradeSubmission(TUGAS_ID, SUB_ID, nilai, GURU),
      `Pengumpulan dengan ID ${SUB_ID} tidak ditemukan.`,
    );
  });
});

describe('AssignmentsService.listSubmissions dengan penyaring graded (#46)', () => {
  it('graded=false hanya belum dinilai; graded=true hanya sudah; tanpa penyaring semuanya', async () => {
    const { db: dbBelum, whereCalls: whereBelum } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [subNama],
    );
    const belum = await svc(dbBelum).listSubmissions(TUGAS_ID, GURU, 'false');
    expect(belum).toEqual([
      expect.objectContaining({ id: SUB_ID, score: null }),
    ]);

    const { db: dbSudah, whereCalls: whereSudah } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [subDinilaiNama],
    );
    const sudah = await svc(dbSudah).listSubmissions(TUGAS_ID, GURU, 'true');
    expect(sudah).toEqual([
      expect.objectContaining({
        id: SUB_ID,
        score: 87,
        feedback: UMPAN,
        gradedBy: GURU_ID,
      }),
    ]);

    const { db: dbSemua, whereCalls: whereSemua } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [subNama, subDinilaiNama],
    );
    expect(await svc(dbSemua).listSubmissions(TUGAS_ID, GURU)).toHaveLength(2);

    // Kondisi SQL yang dikirim ke Postgres: `graded=false` → `score is null`,
    // `graded=true` → `score is not null`, tanpa penyaring → hanya tugas.
    const dialect = new PgDialect();
    const sqlOf = (calls: unknown[]) =>
      dialect.sqlToQuery(calls[calls.length - 1] as never).sql;
    expect(sqlOf(whereBelum)).toContain('"score" is null');
    expect(sqlOf(whereBelum)).not.toContain('is not null');
    expect(sqlOf(whereSudah)).toContain('"score" is not null');
    expect(sqlOf(whereSemua)).not.toContain('"score"');
  });

  it('graded bukan "true"/"false" ditolak 400', async () => {
    const { db } = mockDb([tugasLinear], [{ teacherId: GURU_ID }], [subNama]);
    await ditolak(
      svc(db).listSubmissions(TUGAS_ID, GURU, 'ya'),
      GRADED_FILTER_MESSAGE,
    );
  });
});
