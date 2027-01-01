import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { DrizzleDB } from '../../database/database.module';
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
const PENGUMPULAN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const GURU_ID = '22222222-2222-4222-8222-222222222222';
const GURU_LAIN_ID = '66666666-6666-4666-8666-666666666666';
const SISWA_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = '55555555-5555-4555-8555-555555555555';

/** Sesi pengajar pemilik kelas (pemanggil `AssignmentActor`). */
const GURU = { id: GURU_ID, role: 'teacher' } as const;
/** Sesi pengajar kelas lain — bukan pemilik kelas tugas. */
const GURU_LAIN = { id: GURU_LAIN_ID, role: 'teacher' } as const;
/** Sesi admin — boleh menulis kelas mana pun. */
const ADMIN = { id: ADMIN_ID, role: 'admin' } as const;
/** Sesi peserta terdaftar. */
const SISWA = { id: SISWA_ID, role: 'student' } as const;

/** Waktu "sekarang" tetap untuk pengujian — sebelum tenggat tugas (`BESOK`). */
const SEKARANG = new Date('2027-01-02T10:00:00Z');
/** Tenggat di masa depan (besok, `2027-01-03T23:59:00Z`). */
const BESOK = new Date('2027-01-03T23:59:00Z');
/** Tenggat di masa lalu (`2027-01-01T00:00:00Z`). */
const KEMARIN = new Date('2027-01-01T00:00:00Z');
/**
 * Waktu "sekarang" tetap untuk pengujian tenggat — **setelah** tenggat tugas
 * (`dueAt` = `BESOK`), supaya pengumpulan lewat tenggat bisa diuji tanpa jam
 * dinding.
 */
const LEWAT_TENGGAT = new Date('2027-01-04T00:00:00Z');

const kelasSma12 = {
  id: KELAS_ID,
  title: 'Matematika Persiapan Kelas 12',
  level: 'SMA',
  grade: '12',
  teacherId: GURU_ID,
  createdAt: new Date('2027-01-02T00:00:00Z'),
  updatedAt: new Date('2027-01-02T00:00:00Z'),
};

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

const pengumpulanSiswa = {
  id: PENGUMPULAN_ID,
  assignmentId: TUGAS_ID,
  studentId: SISWA_ID,
  answer: 'Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.',
  score: null,
  feedback: null,
  gradedAt: null,
  gradedBy: null,
  submittedAt: new Date('2027-01-02T02:00:00Z'),
  updatedAt: new Date('2027-01-02T02:00:00Z'),
};

/** Pengumpulan yang sudah dinilai pengajar pemilik kelas. */
const pengumpulanDinilai = {
  ...pengumpulanSiswa,
  score: 87,
  feedback: 'Langkahnya benar; tuliskan alasan tiap langkah.',
  gradedAt: SEKARANG,
  gradedBy: GURU_ID,
  updatedAt: SEKARANG,
};

const pengumpulanDinilaiDenganNama = {
  submission: pengumpulanDinilai,
  fullname: 'Ani',
  email: 'ani@example.test',
};

/** Baris pengumpulan beserta identitas peserta dari JOIN `users`. */
const pengumpulanDenganNama = {
  submission: pengumpulanSiswa,
  fullname: 'Ani',
  email: 'ani@example.test',
};

/**
 * Builder `select` yang mengembalikan baris per panggilan sesuai urutan, lalu
 * memakai ulang kelompok terakhir bila panggilan melebihi jumlahnya (tes yang
 * memanggil layanan berulang dalam satu loop).
 *
 * Mendukung `from().where().limit(1)` (requireClass / requireAssignment /
 * requireEnrollment), `from().innerJoin().where().orderBy()` (listSubmissions),
 * `from().innerJoin().where().limit(1)` (getMySubmission / requireSubmissionView),
 * dan `from().where().orderBy()` yang langsung di-`await`.
 */
function selectSequence(...hasil: unknown[][]) {
  const sisa = [...hasil];
  const whereCalls: unknown[] = [];
  const select = jest.fn(() => {
    const rows: unknown[] =
      sisa.length > 1 ? (sisa.shift() as unknown[]) : (sisa[0] ?? []);
    const builder = {
      from: () => builder,
      innerJoin: () => builder,
      leftJoin: () => builder,
      where: (kondisi?: unknown) => {
        whereCalls.push(kondisi);
        return builder;
      },
      orderBy: jest.fn(() => Promise.resolve(rows)),
      limit: jest.fn(() => Promise.resolve(rows)),
      then: (resolve: (value: unknown[]) => void) => resolve(rows),
    };
    return builder;
  });
  return { select, whereCalls };
}

/** Baris keanggotaan kelas — bukti peserta terdaftar. */
const TERDAFTAR = [{ id: 'enrollment-1' }];
/** Kelas tanpa pengajar. */
const kelasTanpaPengajar = { ...kelasSma12, teacherId: null };

/**
 * Database palsu untuk `AssignmentsService`: `select` mengembalikan baris
 * sesuai urutan panggilan; `insert`/`update` mencatat nilai yang ditulis lalu
 * mengembalikan baris `returning` yang diberikan (`[]` = tidak ada baris —
 * mis. konflik unik / tidak ditemukan); `delete` mengembalikan baris
 * `returning`.
 */
function mockDb(...selectResults: unknown[][]) {
  const insertReturning = jest.fn().mockResolvedValue([tugasLinear]);
  const insertOnConflict = jest
    .fn()
    .mockReturnValue({ returning: insertReturning });
  const insertValues = jest.fn().mockReturnValue({
    returning: insertReturning,
    onConflictDoNothing: insertOnConflict,
  });
  const updateReturning = jest.fn().mockResolvedValue([tugasLinear]);
  const updateWhere = jest.fn().mockReturnValue({ returning: updateReturning });
  const updateSet = jest.fn().mockReturnValue({ where: updateWhere });
  const deleteWhere = jest.fn().mockResolvedValue([]);
  const { select, whereCalls } = selectSequence(...selectResults);
  return {
    db: {
      select,
      insert: jest.fn().mockReturnValue({ values: insertValues }),
      update: jest.fn().mockReturnValue({ set: updateSet }),
      delete: jest.fn().mockReturnValue({ where: deleteWhere }),
    },
    insertValues,
    insertReturning,
    updateSet,
    updateReturning,
    updateWhere,
    deleteWhere,
    whereCalls,
  };
}

describe('parseDueAt — tenggat tugas harus tanggal-waktu ISO 8601 (#45)', () => {
  it('menerima tanggal-waktu ISO 8601 dengan zona waktu', () => {
    expect(parseDueAt('2027-01-03T23:59:00Z')).toEqual(BESOK);
    expect(parseDueAt('2027-01-04T06:59:00+07:00')).toEqual(BESOK);
    expect(parseDueAt('2027-01-03T23:59Z')).toEqual(
      new Date('2027-01-03T23:59:00Z'),
    );
    expect(parseDueAt('  2027-01-03T23:59:00.000Z  ')).toEqual(BESOK);
    expect(parseDueAt('2027-01-03T23:59:00z')).toEqual(BESOK);
  });

  it('menolak tanggal saja, teks bukan tanggal, zona waktu hilang, dan tanggal yang tidak ada', () => {
    for (const buruk of [
      '2027-01-03',
      '2027-01-03T23:59:00',
      '03/01/2027',
      'besok',
      '2027-02-30T10:00:00Z',
      '2027-13-01T10:00:00Z',
      '',
      '   ',
      null,
      undefined,
      7,
      new Date(),
    ]) {
      expect(parseDueAt(buruk)).toBeNull();
    }
  });
});

describe('aturan pengumpulan (#45)', () => {
  it('jawaban di-trim, kosong ditolak, dan di atas 10000 karakter ditolak', () => {
    expect(resolveAnswer('  x = 3  ')).toBe('x = 3');
    for (const buruk of ['', '   ', 'x'.repeat(10001), null, undefined, 7]) {
      expect(() => resolveAnswer(buruk)).toThrow(ANSWER_MESSAGE);
    }
    expect(resolveAnswer('x'.repeat(10000))).toHaveLength(10000);
  });

  it('isPastDue: tenggat null tidak pernah lewat, sebelum tenggat boleh, sesudah tenggat ditolak', () => {
    expect(isPastDue(null, SEKARANG)).toBe(false);
    expect(isPastDue(BESOK, SEKARANG)).toBe(false);
    expect(isPastDue(KEMARIN, SEKARANG)).toBe(true);
    // Tepat pada tenggat belum dianggap lewat.
    expect(isPastDue(SEKARANG, SEKARANG)).toBe(false);
  });
});

describe('AssignmentsService.findAll — tugas satu kelas, terurut tenggat (#45)', () => {
  it('mengembalikan tugas kelas beserta seluruh field tampilan', async () => {
    const { db } = mockDb(
      // requireClass → kelas ada.
      [kelasSma12],
      // findAll → tugas, sudah terurut (dueAt, createdAt).
      [tugasLinear, tugasTanpaTenggat],
    );
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const rows = await service.findAll(KELAS_ID);

    expect(rows).toEqual([
      {
        id: TUGAS_ID,
        classId: KELAS_ID,
        title: 'Latihan persamaan linear',
        instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
        dueAt: BESOK,
        createdBy: GURU_ID,
        createdAt: new Date('2027-01-02T01:00:00Z'),
        updatedAt: new Date('2027-01-02T01:00:00Z'),
      },
      expect.objectContaining({ dueAt: null }),
    ]);
  });

  it('kelas tanpa tugas mengembalikan daftar kosong; kelas tidak ada → 404, bukan daftar kosong', async () => {
    const { db } = mockDb([kelasSma12], []);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    expect(await service.findAll(KELAS_ID)).toEqual([]);

    const { db: dbKosong } = mockDb([]);
    const serviceKosong = new AssignmentsService(
      dbKosong as unknown as DrizzleDB,
    );
    await expect(serviceKosong.findAll(KELAS_ID)).rejects.toThrow(
      NotFoundException,
    );
    // Hanya satu SELECT (requireClass) — tidak ada query tugas sebelum kelas
    // diketahui ada.
    expect(dbKosong.select).toHaveBeenCalledTimes(1);
  });
});

describe('AssignmentsService.findOne — detail tugas lewat id saja (#45)', () => {
  it('mengembalikan tugas yang ada, 404 bila tidak ada', async () => {
    const { db } = mockDb([tugasLinear]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    expect(await service.findOne(TUGAS_ID)).toMatchObject({
      id: TUGAS_ID,
      title: 'Latihan persamaan linear',
      dueAt: BESOK,
    });

    const { db: dbKosong } = mockDb([]);
    const serviceKosong = new AssignmentsService(
      dbKosong as unknown as DrizzleDB,
    );
    await expect(serviceKosong.findOne(TUGAS_ID)).rejects.toThrow(
      `Tugas dengan ID ${TUGAS_ID} tidak ditemukan.`,
    );
  });
});

describe('AssignmentsService.create — buat tugas kelas (#45)', () => {
  it('membuat tugas dengan semua field yang diisi dikirim, tenggat ISO jadi Date, createdBy dari sesi', async () => {
    const { db, insertValues } = mockDb([kelasSma12]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const view = await service.create(
      KELAS_ID,
      {
        title: '  Latihan persamaan linear  ',
        instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
        dueAt: '2027-01-03T23:59:00Z',
      },
      GURU,
    );

    expect(insertValues).toHaveBeenCalledWith({
      classId: KELAS_ID,
      title: 'Latihan persamaan linear',
      instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
      dueAt: BESOK,
      createdBy: GURU_ID,
    });
    expect(view).toMatchObject({ id: TUGAS_ID, classId: KELAS_ID });
  });

  it('tugas tanpa tenggat sah: dueAt null/undefined tersimpan null', async () => {
    for (const dueAt of [undefined, null]) {
      const { db, insertValues } = mockDb([kelasSma12]);
      const service = new AssignmentsService(db as unknown as DrizzleDB);

      await service.create(
        KELAS_ID,
        {
          title: 'Tugas Tanpa Tenggat',
          instructions: 'Kerjakan latihan.',
          dueAt,
        },
        GURU,
      );

      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({ dueAt: null }),
      );
    }
  });

  it('judul di luar 3–255, petunjuk kosong, dan tenggat bukan ISO ditolak 400 tanpa menulis', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    const dasar = {
      title: 'Latihan persamaan linear',
      instructions: 'Kerjakan latihan.',
    };

    for (const title of ['ab', '   ', 'x'.repeat(256)]) {
      await expect(
        service.create(KELAS_ID, { ...dasar, title }, GURU),
      ).rejects.toThrow(ASSIGNMENT_TITLE_MESSAGE);
    }
    for (const instructions of ['', '   ']) {
      await expect(
        service.create(KELAS_ID, { ...dasar, instructions }, GURU),
      ).rejects.toThrow(ASSIGNMENT_INSTRUCTIONS_MESSAGE);
    }
    for (const dueAt of ['2027-01-03', 'besok', '2027-02-30T10:00:00Z']) {
      await expect(
        service.create(KELAS_ID, { ...dasar, dueAt }, GURU),
      ).rejects.toThrow(ASSIGNMENT_DUE_AT_MESSAGE);
    }
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('pengajar kelas lain ditolak 403; admin boleh; peserta ditolak 403', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    const dto = {
      title: 'Tugas Penjarah',
      instructions: 'Kerjakan.',
    };

    await expect(service.create(KELAS_ID, dto, GURU_LAIN)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      service.create(KELAS_ID, dto, { id: SISWA_ID, role: 'student' }),
    ).rejects.toThrow(ForbiddenException);
    expect(db.insert).not.toHaveBeenCalled();

    // Admin boleh — dicatat sebagai pembuatnya.
    const { db: dbAdmin, insertValues } = mockDb([kelasSma12], []);
    const serviceAdmin = new AssignmentsService(
      dbAdmin as unknown as DrizzleDB,
    );
    await serviceAdmin.create(KELAS_ID, dto, ADMIN);
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ createdBy: ADMIN_ID }),
    );
  });

  it('kelas tidak ada → 404 tanpa menulis', async () => {
    const { db } = mockDb([]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(
      service.create(
        KELAS_ID,
        { title: 'Tugas Kelas Hilang', instructions: 'Kerjakan.' },
        GURU,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(db.insert).not.toHaveBeenCalled();
  });
});

describe('AssignmentsService.update — PATCH tugas (#45)', () => {
  it('mengubah tenggat saja tanpa mengirim ulang judul/petunjuk; dueAt null menghapus tenggat', async () => {
    const { db, updateSet } = mockDb([kelasSma12], [tugasLinear]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const view = await service.update(
      KELAS_ID,
      TUGAS_ID,
      { dueAt: '2027-01-05T10:00:00+07:00' },
      GURU,
    );

    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Latihan persamaan linear',
        instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
        dueAt: new Date('2027-01-05T03:00:00Z'),
      }),
    );
    expect(view).toMatchObject({ id: TUGAS_ID });

    // dueAt: null menghapus tenggat.
    const { db: dbHapus, updateSet: setHapus } = mockDb(
      [kelasSma12],
      [tugasLinear],
    );
    const serviceHapus = new AssignmentsService(
      dbHapus as unknown as DrizzleDB,
    );
    await serviceHapus.update(KELAS_ID, TUGAS_ID, { dueAt: null }, GURU);
    expect(setHapus).toHaveBeenCalledWith(
      expect.objectContaining({ dueAt: null }),
    );
  });

  it('tenggat bukan ISO ditolak 400 tanpa menulis', async () => {
    const { db } = mockDb([kelasSma12], [tugasLinear]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(
      service.update(KELAS_ID, TUGAS_ID, { dueAt: '2027-01-05' }, GURU),
    ).rejects.toThrow(ASSIGNMENT_DUE_AT_MESSAGE);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('pengajar kelas lain 403; tugas bukan milik kelas di URL → 404', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(
      service.update(
        KELAS_ID,
        TUGAS_ID,
        { title: 'Judul Penjarah' },
        GURU_LAIN,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(db.select).toHaveBeenCalledTimes(1);
    expect(db.update).not.toHaveBeenCalled();

    const { db: dbKosong } = mockDb([kelasSma12], []);
    const serviceKosong = new AssignmentsService(
      dbKosong as unknown as DrizzleDB,
    );
    await expect(
      serviceKosong.update(KELAS_ID, TUGAS_ID, { title: 'Judul Baru' }, GURU),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('AssignmentsService.remove — hapus tugas (#45)', () => {
  it('menghapus tugas dan mengembalikan { message, data }', async () => {
    const { db, deleteWhere } = mockDb([kelasSma12], [tugasLinear]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const hasil = await service.remove(KELAS_ID, TUGAS_ID, GURU);

    expect(deleteWhere).toHaveBeenCalled();
    expect(hasil).toMatchObject({
      message: 'Tugas berhasil dihapus',
      data: {
        id: TUGAS_ID,
        classId: KELAS_ID,
        title: 'Latihan persamaan linear',
      },
    });
  });

  it('pengajar kelas lain ditolak 403 tanpa menghapus', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(service.remove(KELAS_ID, TUGAS_ID, GURU_LAIN)).rejects.toThrow(
      ForbiddenException,
    );
    expect(db.delete).not.toHaveBeenCalled();
  });
});

describe('AssignmentsService.submit — peserta mengumpulkan jawaban teks (#45)', () => {
  it('peserta terdaftar mengumpulkan: jawaban di-trim, baris ditulis dengan studentId dari sesi', async () => {
    const { db, insertValues, insertReturning } = mockDb(
      // requireAssignmentById → tugas ada (bertenggat besok).
      [tugasLinear],
      // requireEnrollment → anggota kelas.
      TERDAFTAR,
      // requireSubmissionView → pengumpulan yang baru dibuat, dengan nama.
      [pengumpulanDenganNama],
    );
    insertReturning.mockResolvedValue([pengumpulanSiswa]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const view = await service.submit(
      TUGAS_ID,
      '  Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.  ',
      SISWA,
      SEKARANG,
    );

    expect(insertValues).toHaveBeenCalledWith({
      assignmentId: TUGAS_ID,
      studentId: SISWA_ID,
      answer: 'Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.',
    });
    expect(view).toEqual({
      id: PENGUMPULAN_ID,
      assignmentId: TUGAS_ID,
      studentId: SISWA_ID,
      studentName: 'Ani',
      studentEmail: 'ani@example.test',
      answer: 'Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.',
      submittedAt: new Date('2027-01-02T02:00:00Z'),
      updatedAt: new Date('2027-01-02T02:00:00Z'),
      // Pengumpulan baru belum dinilai (#46): nilai/umpan balik kosong, bukan 0.
      score: null,
      feedback: null,
      gradedAt: null,
      gradedBy: null,
    });
  });

  it('peserta yang belum terdaftar di kelas ditolak 403 tanpa menulis pengumpulan', async () => {
    const { db } = mockDb(
      // tugas ada...
      [tugasLinear],
      // ...tetapi tidak ada baris class_enrollments untuk peserta ini.
      [],
    );
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(
      service.submit(TUGAS_ID, 'x = 3', SISWA, SEKARANG),
    ).rejects.toThrow('Anda belum terdaftar di kelas ini.');
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('pengajar dan admin tidak mengumpulkan tugas (403)', async () => {
    for (const who of [GURU, ADMIN]) {
      const { db } = mockDb([tugasLinear]);
      const service = new AssignmentsService(db as unknown as DrizzleDB);

      await expect(
        service.submit(TUGAS_ID, 'x = 3', who, SEKARANG),
      ).rejects.toThrow('Hanya peserta yang dapat mengumpulkan tugas.');
      // Tidak ada pemeriksaan keanggotaan untuk peran selain peserta.
      expect(db.select).toHaveBeenCalledTimes(1);
      expect(db.insert).not.toHaveBeenCalled();
    }
  });

  it('setelah tenggat lewat ditolak 400 tanpa INSERT', async () => {
    const { db } = mockDb([tugasLinear], TERDAFTAR);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(
      service.submit(TUGAS_ID, 'x = 3', SISWA, LEWAT_TENGGAT),
    ).rejects.toThrow(PAST_DUE_MESSAGE);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('tugas tanpa tenggat tidak pernah lewat — dikumpulkan walau waktunya jauh', async () => {
    const { db: dbTanpaTenggat, insertValues } = mockDb(
      [tugasTanpaTenggat],
      TERDAFTAR,
      [pengumpulanDenganNama],
    );
    const serviceTanpaTenggat = new AssignmentsService(
      dbTanpaTenggat as unknown as DrizzleDB,
    );

    await expect(
      serviceTanpaTenggat.submit(
        TUGAS_ID,
        'x = 3',
        SISWA,
        new Date('2099-01-01T00:00:00Z'),
      ),
    ).resolves.toMatchObject({ id: PENGUMPULAN_ID });
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ answer: 'x = 3' }),
    );
  });

  it('POST kedua untuk tugas yang sama ditolak 409 (satu pengumpulan per tugas)', async () => {
    const { db, insertReturning } = mockDb([tugasLinear], TERDAFTAR);
    // ON CONFLICT DO NOTHING pada indeks unik (assignment_id, student_id)
    // tidak mengembalikan baris → peserta sudah pernah mengumpulkan.
    insertReturning.mockResolvedValue([]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(
      service.submit(TUGAS_ID, 'x = 3', SISWA, SEKARANG),
    ).rejects.toThrow(ConflictException);
  });

  it('jawaban kosong ditolak 400 dan tugas yang tidak ada 404', async () => {
    const { db } = mockDb([tugasLinear], TERDAFTAR);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    await expect(
      service.submit(TUGAS_ID, '   ', SISWA, SEKARANG),
    ).rejects.toThrow(BadRequestException);
    expect(db.insert).not.toHaveBeenCalled();

    const { db: dbKosong } = mockDb([]);
    const serviceKosong = new AssignmentsService(
      dbKosong as unknown as DrizzleDB,
    );
    await expect(
      serviceKosong.submit(TUGAS_ID, 'x = 3', SISWA, SEKARANG),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('AssignmentsService.updateMySubmission — ganti jawaban sebelum tenggat (#45)', () => {
  it('mengganti jawaban pada baris yang sama (submittedAt tetap)', async () => {
    const { db, updateSet, updateReturning } = mockDb(
      [tugasLinear],
      TERDAFTAR,
      // requireSubmissionView → pengumpulan setelah perubahan.
      [
        {
          submission: {
            ...pengumpulanSiswa,
            answer: 'Cara lain: pindahkan 4 ke kanan lalu bagi dua.',
            updatedAt: new Date('2027-01-02T03:00:00Z'),
          },
          fullname: 'Ani',
          email: 'ani@example.test',
        },
      ],
    );
    updateReturning.mockResolvedValue([pengumpulanSiswa]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const view = await service.updateMySubmission(
      TUGAS_ID,
      '  Cara lain: pindahkan 4 ke kanan lalu bagi dua.  ',
      SISWA,
      SEKARANG,
    );

    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        answer: 'Cara lain: pindahkan 4 ke kanan lalu bagi dua.',
      }),
    );
    // `submittedAt` tidak ditimpa — kapan pertama kali dikumpulkan tetap.
    expect(updateSet.mock.calls[0][0]).not.toHaveProperty('submittedAt');
    // `updatedAt` yang bergerak, bukan `submittedAt` di baris yang dikembalikan.
    expect(view).toMatchObject({
      id: PENGUMPULAN_ID,
      answer: 'Cara lain: pindahkan 4 ke kanan lalu bagi dua.',
      submittedAt: new Date('2027-01-02T02:00:00Z'),
      updatedAt: new Date('2027-01-02T03:00:00Z'),
    });
  });

  it('setelah tenggat lewat ganti jawaban ditolak 400', async () => {
    const { db, updateWhere } = mockDb([tugasLinear], TERDAFTAR);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(
      service.updateMySubmission(
        TUGAS_ID,
        'Jawaban baru.',
        SISWA,
        LEWAT_TENGGAT,
      ),
    ).rejects.toThrow(PAST_DUE_MESSAGE);
    // Tidak ada UPDATE yang terkirim ke basis data.
    expect(updateWhere).not.toHaveBeenCalled();
  });

  it('peserta yang belum pernah mengumpulkan ditolak 404', async () => {
    const { db, updateReturning } = mockDb([tugasLinear], TERDAFTAR);
    updateReturning.mockResolvedValue([]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(
      service.updateMySubmission(TUGAS_ID, 'Jawaban baru.', SISWA, SEKARANG),
    ).rejects.toThrow('Belum ada pengumpulan untuk diubah.');
  });

  it('revisi jawaban mengosongkan nilai yang sudah ada (#46)', async () => {
    // Pengajar sudah menilai jawaban lama; peserta merevisi sebelum tenggat.
    const { db, updateSet } = mockDb(
      [tugasLinear],
      TERDAFTAR,
      [{ answer: pengumpulanSiswa.answer }],
      [
        {
          submission: {
            ...pengumpulanSiswa,
            answer: 'Jawaban revisi.',
            score: null,
            feedback: null,
            gradedAt: null,
            gradedBy: null,
          },
          fullname: 'Ani',
          email: 'ani@example.test',
        },
      ],
    );
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const view = await service.updateMySubmission(
      TUGAS_ID,
      'Jawaban revisi.',
      SISWA,
      SEKARANG,
    );

    // Nilai lama menempel pada teks lama: revisi mengosongkan score, feedback,
    // graded_at, dan graded_by supaya pengumpulan kembali ke antrean penilaian.
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        score: null,
        feedback: null,
        gradedAt: null,
        gradedBy: null,
      }),
    );
    expect(view).toMatchObject({
      score: null,
      feedback: null,
      gradedAt: null,
      gradedBy: null,
    });
  });

  it('revisi dengan jawaban yang sama persis tidak menghapus nilai (#46)', async () => {
    // Pengiriman ulang teks yang sama (mis. klik ganda) adalah no-op: nilai
    // pengajar tidak boleh ikut hilang.
    const { db, updateSet } = mockDb(
      [tugasLinear],
      TERDAFTAR,
      [{ answer: pengumpulanSiswa.answer }],
      [
        {
          submission: { ...pengumpulanSiswa, score: 88, feedback: 'Bagus.' },
          fullname: 'Ani',
          email: 'ani@example.test',
        },
      ],
    );
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await service.updateMySubmission(
      TUGAS_ID,
      pengumpulanSiswa.answer,
      SISWA,
      SEKARANG,
    );

    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ answer: pengumpulanSiswa.answer }),
    );
    const set = updateSet.mock.calls[0][0] as Record<string, unknown>;
    expect(set.score).toBeUndefined();
    expect(set.gradedAt).toBeUndefined();
  });
});

describe('AssignmentsService.getMySubmission — pengumpulan sendiri (#45)', () => {
  it('mengembalikan pengumpulan sendiri; null bila belum mengumpulkan', async () => {
    const { db } = mockDb([tugasLinear], TERDAFTAR, [pengumpulanDenganNama]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    expect(await service.getMySubmission(TUGAS_ID, SISWA)).toMatchObject({
      id: PENGUMPULAN_ID,
      studentId: SISWA_ID,
      studentName: 'Ani',
      answer: 'Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.',
    });

    // Belum mengumpulkan → `null`, bukan 404: keadaan normal halaman tugas.
    const { db: dbBelum } = mockDb([tugasLinear], TERDAFTAR, []);
    const serviceBelum = new AssignmentsService(
      dbBelum as unknown as DrizzleDB,
    );
    expect(await serviceBelum.getMySubmission(TUGAS_ID, SISWA)).toBeNull();
  });

  it('peserta belum terdaftar dan pengajar/admin ditolak 403', async () => {
    const { db } = mockDb([tugasLinear], []);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    await expect(service.getMySubmission(TUGAS_ID, SISWA)).rejects.toThrow(
      'Anda belum terdaftar di kelas ini.',
    );

    for (const who of [GURU, ADMIN]) {
      const { db: dbLain } = mockDb([tugasLinear]);
      const serviceLain = new AssignmentsService(
        dbLain as unknown as DrizzleDB,
      );
      await expect(serviceLain.getMySubmission(TUGAS_ID, who)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });
});

describe('AssignmentsService.listSubmissions — pengajar melihat pengumpulan kelasnya (#45)', () => {
  it('pengajar pemilik kelas menerima seluruh pengumpulan tugas, terurut nama', async () => {
    const { db } = mockDb(
      // requireAssignmentById → tugas ada.
      [tugasLinear],
      // requireTeacherOfAssignment → kelas milik pengajar ini.
      [{ teacherId: GURU_ID }],
      // listSubmissions → baris pengumpulan + identitas peserta.
      [pengumpulanDenganNama],
    );
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const rows = await service.listSubmissions(TUGAS_ID, GURU);

    expect(rows).toEqual([
      {
        id: PENGUMPULAN_ID,
        assignmentId: TUGAS_ID,
        studentId: SISWA_ID,
        studentName: 'Ani',
        studentEmail: 'ani@example.test',
        answer: 'Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.',
        submittedAt: new Date('2027-01-02T02:00:00Z'),
        updatedAt: new Date('2027-01-02T02:00:00Z'),
        score: null,
        feedback: null,
        gradedAt: null,
        gradedBy: null,
      },
    ]);
  });

  it('pengajar kelas lain 403; peserta 403; admin boleh; tugas tanpa pengajar hanya admin', async () => {
    const { db } = mockDb([tugasLinear], [{ teacherId: GURU_ID }]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    await expect(service.listSubmissions(TUGAS_ID, GURU_LAIN)).rejects.toThrow(
      ForbiddenException,
    );

    const { db: dbSiswa } = mockDb([tugasLinear]);
    const serviceSiswa = new AssignmentsService(
      dbSiswa as unknown as DrizzleDB,
    );
    await expect(serviceSiswa.listSubmissions(TUGAS_ID, SISWA)).rejects.toThrow(
      'Hanya pengajar kelas ini yang dapat melihat pengumpulan tugas.',
    );
    // Peran ditolak sebelum kelasnya dibaca: hanya satu SELECT (tugas).
    expect(dbSiswa.select).toHaveBeenCalledTimes(1);

    // Admin tidak perlu memeriksa kepemilikan — cukup dua SELECT.
    const { db: dbAdmin } = mockDb([tugasLinear], [pengumpulanDenganNama]);
    const serviceAdmin = new AssignmentsService(
      dbAdmin as unknown as DrizzleDB,
    );
    await expect(
      serviceAdmin.listSubmissions(TUGAS_ID, ADMIN),
    ).resolves.toEqual([expect.objectContaining({ id: PENGUMPULAN_ID })]);
    expect(dbAdmin.select).toHaveBeenCalledTimes(2);

    // Kelas tanpa pengajar: pengajar tidak punya klaim atas pengumpulannya.
    const { db: dbTanpaGuru } = mockDb([tugasLinear], [{ teacherId: null }]);
    const serviceTanpaGuru = new AssignmentsService(
      dbTanpaGuru as unknown as DrizzleDB,
    );
    await expect(
      serviceTanpaGuru.listSubmissions(TUGAS_ID, GURU),
    ).rejects.toThrow(ForbiddenException);
  });

  it('tugas yang tidak ada → 404 sebelum aturan peran bicara', async () => {
    const { db } = mockDb([]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    await expect(service.listSubmissions(TUGAS_ID, GURU)).rejects.toThrow(
      NotFoundException,
    );
    expect(db.select).toHaveBeenCalledTimes(1);
  });
});

describe('Kelas tanpa pengajar pada pembuatan tugas (#45)', () => {
  it('kelas tanpa pengajar hanya bisa ditulisi admin', async () => {
    const { db } = mockDb([kelasTanpaPengajar]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);
    const dto = { title: 'Tugas Tanpa Pengajar', instructions: 'Kerjakan.' };

    await expect(service.create(KELAS_ID, dto, GURU)).rejects.toThrow(
      ForbiddenException,
    );

    const { db: dbAdmin, insertValues } = mockDb([kelasTanpaPengajar], []);
    const serviceAdmin = new AssignmentsService(
      dbAdmin as unknown as DrizzleDB,
    );
    await expect(
      serviceAdmin.create(KELAS_ID, dto, ADMIN),
    ).resolves.toMatchObject({
      id: TUGAS_ID,
    });
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ createdBy: ADMIN_ID }),
    );
  });
});

describe('aturan penilaian tugas (#46)', () => {
  it('nilai: bilangan bulat 0–100 inklusif, nol sah, di luar rentang/pecahan/teks ditolak', () => {
    expect(resolveGradeScore(0)).toBe(0);
    expect(resolveGradeScore(87)).toBe(87);
    expect(resolveGradeScore(100)).toBe(100);
    for (const buruk of [-1, 101, 87.5, '87', null, undefined, NaN, Infinity]) {
      expect(() => resolveGradeScore(buruk)).toThrow(GRADE_SCORE_MESSAGE);
    }
  });

  it('umpan balik: teks di-trim, boleh kosong (jadi null), maksimal 2000 karakter', () => {
    expect(resolveFeedback('  Perbaiki langkah kedua.  ')).toBe(
      'Perbaiki langkah kedua.',
    );
    // Dinilai tanpa komentar: kuncinya ada, isinya kosong → tersimpan null.
    expect(resolveFeedback('')).toBeNull();
    expect(resolveFeedback('   ')).toBeNull();
    expect(resolveFeedback('x'.repeat(2000))).toHaveLength(2000);
    // Tidak dikirim atau bukan teks ditolak — `gradeSubmission` frontend
    // menolak `typeof feedback !== 'string'`.
    for (const buruk of ['x'.repeat(2001), undefined, null, 7]) {
      expect(() => resolveFeedback(buruk)).toThrow(FEEDBACK_MESSAGE);
    }
  });

  it('parseGradedFilter: "true"/"false" jadi boolean, kosong jadi null, lainnya 400', () => {
    expect(parseGradedFilter('true')).toBe(true);
    expect(parseGradedFilter('false')).toBe(false);
    expect(parseGradedFilter(true)).toBe(true);
    expect(parseGradedFilter(false)).toBe(false);
    expect(parseGradedFilter(undefined)).toBeNull();
    expect(parseGradedFilter(null)).toBeNull();
    for (const buruk of ['ya', '1', '', 'TRUE!', 1]) {
      expect(() => parseGradedFilter(buruk)).toThrow(GRADED_FILTER_MESSAGE);
    }
  });
});

describe('AssignmentsService.gradeSubmission — pengajar menilai pengumpulan (#46)', () => {
  it('pengajar pemilik kelas menilai: nilai + umpan balik tersimpan, gradedAt/gradedBy dari sesi', async () => {
    const { db, updateSet } = mockDb(
      // requireAssignmentById → tugas ada.
      [tugasLinear],
      // requireTeacherOfAssignment → kelas milik pengajar ini.
      [{ teacherId: GURU_ID }],
      // requireSubmissionViewById → pengumpulan yang baru dinilai.
      [pengumpulanDinilaiDenganNama],
    );
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const view = await service.gradeSubmission(
      TUGAS_ID,
      PENGUMPULAN_ID,
      {
        score: 87,
        feedback: '  Langkahnya benar; tuliskan alasan tiap langkah.  ',
      },
      GURU,
      SEKARANG,
    );

    expect(updateSet).toHaveBeenCalledWith({
      score: 87,
      feedback: 'Langkahnya benar; tuliskan alasan tiap langkah.',
      gradedAt: SEKARANG,
      gradedBy: GURU_ID,
      updatedAt: SEKARANG,
    });
    expect(view).toEqual({
      id: PENGUMPULAN_ID,
      assignmentId: TUGAS_ID,
      studentId: SISWA_ID,
      studentName: 'Ani',
      studentEmail: 'ani@example.test',
      answer: 'Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.',
      submittedAt: new Date('2027-01-02T02:00:00Z'),
      updatedAt: SEKARANG,
      score: 87,
      feedback: 'Langkahnya benar; tuliskan alasan tiap langkah.',
      gradedAt: SEKARANG,
      gradedBy: GURU_ID,
    });
  });

  it('nilai 0 sah; umpan balik kosong tersimpan null', async () => {
    const { db, updateSet } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [
        {
          submission: {
            ...pengumpulanDinilai,
            score: 0,
            feedback: null,
          },
          fullname: 'Ani',
          email: 'ani@example.test',
        },
      ],
    );
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const view = await service.gradeSubmission(
      TUGAS_ID,
      PENGUMPULAN_ID,
      { score: 0, feedback: '   ' },
      GURU,
      SEKARANG,
    );

    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ score: 0, feedback: null }),
    );
    expect(view).toMatchObject({ score: 0, feedback: null });
  });

  it('menilai ulang menimpa nilai lama dengan nilai, waktu, dan penilai yang baru', async () => {
    const NANTI = new Date('2027-01-03T08:00:00Z');
    const { db, updateSet } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [
        {
          submission: {
            ...pengumpulanDinilai,
            score: 95,
            feedback: 'Sempurna setelah diperbaiki.',
            gradedAt: NANTI,
            updatedAt: NANTI,
          },
          fullname: 'Ani',
          email: 'ani@example.test',
        },
      ],
    );
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    const view = await service.gradeSubmission(
      TUGAS_ID,
      PENGUMPULAN_ID,
      { score: 95, feedback: 'Sempurna setelah diperbaiki.' },
      GURU,
      NANTI,
    );

    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        score: 95,
        gradedAt: NANTI,
        gradedBy: GURU_ID,
      }),
    );
    expect(view).toMatchObject({
      score: 95,
      feedback: 'Sempurna setelah diperbaiki.',
      gradedAt: NANTI,
    });
  });

  it('nilai di luar 0–100 atau bukan bilangan bulat ditolak 400 tanpa UPDATE', async () => {
    for (const score of [-1, 101, 87.5, '87', null, undefined]) {
      const { db } = mockDb([tugasLinear], [{ teacherId: GURU_ID }]);
      const service = new AssignmentsService(db as unknown as DrizzleDB);

      await expect(
        service.gradeSubmission(
          TUGAS_ID,
          PENGUMPULAN_ID,
          { score, feedback: 'Baik.' },
          GURU,
        ),
      ).rejects.toThrow(GRADE_SCORE_MESSAGE);
      expect(db.update).not.toHaveBeenCalled();
    }

    // Umpan balik tidak dikirim atau terlalu panjang juga ditolak tanpa UPDATE.
    for (const feedback of [undefined, null, 7, 'x'.repeat(2001)]) {
      const { db } = mockDb([tugasLinear], [{ teacherId: GURU_ID }]);
      const service = new AssignmentsService(db as unknown as DrizzleDB);

      await expect(
        service.gradeSubmission(
          TUGAS_ID,
          PENGUMPULAN_ID,
          { score: 80, feedback },
          GURU,
        ),
      ).rejects.toThrow(FEEDBACK_MESSAGE);
      expect(db.update).not.toHaveBeenCalled();
    }
  });

  it('pengajar kelas lain 403, peserta 403, admin boleh; tugas tidak ada → 404', async () => {
    // Pengajar kelas lain: bukan pemilik kelas tugas.
    const { db: dbLain } = mockDb([tugasLinear], [{ teacherId: GURU_ID }]);
    const serviceLain = new AssignmentsService(dbLain as unknown as DrizzleDB);
    await expect(
      serviceLain.gradeSubmission(
        TUGAS_ID,
        PENGUMPULAN_ID,
        { score: 80, feedback: 'Baik.' },
        GURU_LAIN,
      ),
    ).rejects.toThrow(
      'Anda bukan pengajar kelas ini; pengumpulan tugas kelas lain tidak dapat menilai.',
    );
    expect(dbLain.update).not.toHaveBeenCalled();

    // Peserta: ditolak sebelum kelasnya dibaca (rute `@Roles('teacher','admin')`).
    const { db: dbSiswa } = mockDb([tugasLinear]);
    const serviceSiswa = new AssignmentsService(
      dbSiswa as unknown as DrizzleDB,
    );
    await expect(
      serviceSiswa.gradeSubmission(
        TUGAS_ID,
        PENGUMPULAN_ID,
        { score: 80, feedback: 'Baik.' },
        SISWA,
      ),
    ).rejects.toThrow('Hanya pengajar kelas ini yang dapat menilai');
    expect(dbSiswa.select).toHaveBeenCalledTimes(1);

    // Admin: tidak perlu memeriksa kepemilikan kelas, dan tercatat sebagai penilai.
    const { db: dbAdmin, updateSet } = mockDb(
      [tugasLinear],
      [pengumpulanDinilaiDenganNama],
    );
    const serviceAdmin = new AssignmentsService(
      dbAdmin as unknown as DrizzleDB,
    );
    await expect(
      serviceAdmin.gradeSubmission(
        TUGAS_ID,
        PENGUMPULAN_ID,
        { score: 80, feedback: 'Baik.' },
        ADMIN,
      ),
    ).resolves.toMatchObject({ id: PENGUMPULAN_ID });
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ gradedBy: ADMIN_ID }),
    );
    expect(dbAdmin.select).toHaveBeenCalledTimes(2);

    // Tugas yang tidak ada → 404 sebelum aturan peran bicara.
    const { db: dbKosong } = mockDb([]);
    const serviceKosong = new AssignmentsService(
      dbKosong as unknown as DrizzleDB,
    );
    await expect(
      serviceKosong.gradeSubmission(
        TUGAS_ID,
        PENGUMPULAN_ID,
        { score: 80, feedback: 'Baik.' },
        GURU,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(dbKosong.select).toHaveBeenCalledTimes(1);
  });

  it('pengumpulan yang tidak ada (atau milik tugas lain) → 404', async () => {
    // UPDATE ... WHERE id = ? AND assignment_id = ? tidak mengembalikan baris:
    // id pengumpulan tugas lain memang tidak ada di bawah tugas ini.
    const { db: dbTanpaBaris, updateReturning } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
    );
    updateReturning.mockResolvedValue([]);
    const serviceKosong = new AssignmentsService(
      dbTanpaBaris as unknown as DrizzleDB,
    );

    await expect(
      serviceKosong.gradeSubmission(
        TUGAS_ID,
        PENGUMPULAN_ID,
        { score: 80, feedback: 'Baik.' },
        GURU,
      ),
    ).rejects.toThrow(
      `Pengumpulan dengan ID ${PENGUMPULAN_ID} tidak ditemukan.`,
    );
  });
});

describe('AssignmentsService.listSubmissions dengan penyaring graded (#46)', () => {
  it('graded=false hanya pengumpulan belum dinilai; graded=true hanya yang sudah; tanpa penyaring semuanya', async () => {
    // Pembacaan database palsu tidak menjalankan `WHERE`, jadi yang diperiksa
    // adalah **kondisi SQL** yang dibangun: `score is null` / `is not null`.
    const belumDinilai = {
      submission: pengumpulanSiswa,
      fullname: 'Ani',
      email: 'ani@example.test',
    };
    const sudahDinilai = pengumpulanDinilaiDenganNama;

    const { db: dbBelum, whereCalls: whereBelum } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [belumDinilai],
    );
    const serviceBelum = new AssignmentsService(
      dbBelum as unknown as DrizzleDB,
    );
    const belum = await serviceBelum.listSubmissions(TUGAS_ID, GURU, 'false');
    expect(belum).toEqual([
      expect.objectContaining({ id: PENGUMPULAN_ID, score: null }),
    ]);

    const { db: dbSudah, whereCalls: whereSudah } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [sudahDinilai],
    );
    const serviceSudah = new AssignmentsService(
      dbSudah as unknown as DrizzleDB,
    );
    const sudah = await serviceSudah.listSubmissions(TUGAS_ID, GURU, 'true');
    expect(sudah).toEqual([
      expect.objectContaining({
        id: PENGUMPULAN_ID,
        score: 87,
        feedback: 'Langkahnya benar; tuliskan alasan tiap langkah.',
        gradedBy: GURU_ID,
      }),
    ]);

    // Tanpa penyaring (undefined) → semua pengumpulan tugas.
    const { db: dbSemua, whereCalls: whereSemua } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [belumDinilai, sudahDinilai],
    );
    const serviceSemua = new AssignmentsService(
      dbSemua as unknown as DrizzleDB,
    );
    expect(await serviceSemua.listSubmissions(TUGAS_ID, GURU)).toHaveLength(2);

    // Kondisi SQL yang sebenarnya dikirim ke Postgres: `graded=false` →
    // `score is null`, `graded=true` → `score is not null`, tanpa penyaring →
    // hanya saring tugas.
    const dialect = new PgDialect();
    const sqlOf = (calls: unknown[]) =>
      dialect.sqlToQuery(calls[calls.length - 1] as never).sql;
    expect(sqlOf(whereBelum)).toContain('"score" is null');
    expect(sqlOf(whereBelum)).not.toContain('is not null');
    expect(sqlOf(whereSudah)).toContain('"score" is not null');
    expect(sqlOf(whereSemua)).not.toContain('"score"');
  });

  it('graded bukan "true"/"false" ditolak 400', async () => {
    const { db } = mockDb(
      [tugasLinear],
      [{ teacherId: GURU_ID }],
      [pengumpulanDenganNama],
    );
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(service.listSubmissions(TUGAS_ID, GURU, 'ya')).rejects.toThrow(
      GRADED_FILTER_MESSAGE,
    );
  });
});

describe('AssignmentsService.getMySubmission — siswa melihat nilai & umpan balik (#46)', () => {
  it('pengumpulan yang sudah dinilai mengembalikan score, feedback, gradedAt, gradedBy', async () => {
    const { db } = mockDb([tugasLinear], TERDAFTAR, [
      pengumpulanDinilaiDenganNama,
    ]);
    const service = new AssignmentsService(db as unknown as DrizzleDB);

    await expect(service.getMySubmission(TUGAS_ID, SISWA)).resolves.toEqual({
      id: PENGUMPULAN_ID,
      assignmentId: TUGAS_ID,
      studentId: SISWA_ID,
      studentName: 'Ani',
      studentEmail: 'ani@example.test',
      answer: 'Kurangkan 4 dari kedua sisi, lalu bagi dua sehingga x = 3.',
      submittedAt: new Date('2027-01-02T02:00:00Z'),
      updatedAt: SEKARANG,
      score: 87,
      feedback: 'Langkahnya benar; tuliskan alasan tiap langkah.',
      gradedAt: SEKARANG,
      gradedBy: GURU_ID,
    });
  });
});
