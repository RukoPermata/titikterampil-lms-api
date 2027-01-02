import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DrizzleDB } from '../../database/database.module';
import { createMockDb } from '../../../test-support/db-mock';
import { ClassesService } from './classes.service';

const KELAS_ID = '11111111-1111-4111-8111-111111111111';
const GURU_ID = '22222222-2222-4222-8222-222222222222';
const SISWA_ID = '33333333-3333-4333-8333-333333333333';

const kelasSma12 = {
  id: KELAS_ID,
  title: 'Matematika Persiapan Kelas 12',
  level: 'SMA',
  grade: '12',
  teacherId: GURU_ID,
  createdAt: new Date('2027-01-02T00:00:00Z'),
  updatedAt: new Date('2027-01-02T00:00:00Z'),
};
const kelasSd = { ...kelasSma12, level: 'SD', grade: '4', teacherId: null };

const mockDb = (...hasil: unknown[][]) =>
  createMockDb(hasil, {
    defaultRow: { id: KELAS_ID },
    defaultDeleteRows: [{ id: KELAS_ID }],
    includeThen: false,
  });

const buat = (...hasil: unknown[][]) => {
  const { db } = mockDb(...hasil);
  return { db, service: new ClassesService(db as unknown as DrizzleDB) };
};

describe('ClassesService.create — validasi jenjang/kelas dan penugasan pengajar (#42)', () => {
  it('menolak kelas yang tingkatnya tidak cocok dengan jenjangnya', async () => {
    const { db, service } = buat();

    await expect(
      service.create({ title: 'Kelas Aneh', level: 'SD', grade: '12' as never }),
    ).rejects.toThrow('Pilihan kelas tidak sesuai dengan jenjang.');
    // Tidak ada INSERT bila pasangan tidak cocok.
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('membuat kelas dengan pengajar yang sah dan mengembalikan nama pengajarnya', async () => {
    const { service } = buat(
      [{ id: GURU_ID, role: 'teacher' }],
      [{ class: kelasSma12, teacherName: 'Budi Santoso' }],
    );

    const view = await service.create({
      title: '  Matematika Persiapan Kelas 12  ',
      level: 'SMA',
      grade: '12' as never,
      teacherId: GURU_ID,
    });

    expect(view).toMatchObject({
      id: KELAS_ID,
      title: 'Matematika Persiapan Kelas 12',
      level: 'SMA',
      grade: '12',
      teacherId: GURU_ID,
      teacherName: 'Budi Santoso',
    });
  });

  it('membuat kelas tanpa pengajar (teacherId null/undefined tanpa query users)', async () => {
    for (const teacherId of [undefined, null]) {
      const { service } = buat([
        { class: { ...kelasSma12, teacherId: null }, teacherName: null },
      ]);

      const view = await service.create({
        title: 'Kelas Tanpa Pengajar',
        level: 'SMA',
        grade: '12' as never,
        teacherId,
      });

      expect(view.teacherId).toBeNull();
      expect(view.teacherName).toBeNull();
    }
  });

  it('menolak penugasan akun yang bukan pengajar (peserta dan admin)', async () => {
    for (const role of ['student', 'admin']) {
      const { db, service } = buat([{ id: SISWA_ID, role }]);

      await expect(
        service.create({
          title: 'Kelas Salah Pengajar',
          level: 'SMA',
          grade: '12' as never,
          teacherId: SISWA_ID,
        }),
      ).rejects.toThrow('Akun yang dipilih bukan pengajar.');
      expect(db.insert).not.toHaveBeenCalled();
    }
  });

  it('menolak teacherId yang tidak menunjuk akun mana pun (404)', async () => {
    const { db, service } = buat([]);

    await expect(
      service.create({
        title: 'Kelas Pengajar Hilang',
        level: 'SMA',
        grade: '12' as never,
        teacherId: GURU_ID,
      }),
    ).rejects.toThrow(NotFoundException);
    expect(db.insert).not.toHaveBeenCalled();
  });
});

describe('ClassesService.update — PATCH sebagian, penugasan dan pelepasan pengajar (#42)', () => {
  it('menolak PATCH grade/level yang tidak cocok dengan pasangan tersimpan', async () => {
    const { db, service } = buat(
      [{ class: kelasSd, teacherName: null }],
      [{ class: kelasSd, teacherName: null }],
    );

    // Hanya grade dikirim: pasangan efektifnya SD + 12 → ditolak.
    await expect(
      service.update(KELAS_ID, { grade: '12' as never }),
    ).rejects.toThrow('Pilihan kelas tidak sesuai dengan jenjang.');
    // Hanya level dikirim: SMA + 4 (kelas tersimpan) → ditolak.
    await expect(service.update(KELAS_ID, { level: 'SMA' })).rejects.toThrow(
      BadRequestException,
    );
    expect(db.update).not.toHaveBeenCalled();
  });

  it('menugaskan pengajar lewat PATCH teacherId', async () => {
    const { service } = buat(
      [{ class: { ...kelasSma12, teacherId: null }, teacherName: null }],
      [{ id: GURU_ID, role: 'teacher' }],
      [{ class: kelasSma12, teacherName: 'Budi Santoso' }],
    );

    const view = await service.update(KELAS_ID, { teacherId: GURU_ID });

    expect(view.teacherId).toBe(GURU_ID);
    expect(view.teacherName).toBe('Budi Santoso');
  });

  it('melepas pengajar dengan teacherId null', async () => {
    const { service } = buat(
      [{ class: kelasSma12, teacherName: 'Budi Santoso' }],
      [{ class: { ...kelasSma12, teacherId: null }, teacherName: null }],
    );

    const view = await service.update(KELAS_ID, { teacherId: null });

    expect(view.teacherId).toBeNull();
    expect(view.teacherName).toBeNull();
  });

  it('tidak menyentuh penugasan bila teacherId tidak dikirim', async () => {
    const { service } = buat(
      [{ class: kelasSma12, teacherName: 'Budi Santoso' }],
      [{ class: { ...kelasSma12, title: 'Judul Baru' }, teacherName: 'Budi Santoso' }],
    );

    const view = await service.update(KELAS_ID, { title: 'Judul Baru' });

    expect(view.title).toBe('Judul Baru');
    expect(view.teacherId).toBe(GURU_ID);
  });

  it('menerima PATCH jenjang+kelas yang cocok dan menolak pengajar yang bukan teacher', async () => {
    const { service } = buat(
      [{ class: kelasSd, teacherName: null }],
      [{ id: SISWA_ID, role: 'student' }],
    );

    // Pasangan sama-sama dikirim dan cocok → lolos validasi pasangan, lalu
    // gagal di penugasan pengajar karena akunnya peserta.
    await expect(
      service.update(KELAS_ID, {
        level: 'SMA',
        grade: '12' as never,
        teacherId: SISWA_ID,
      }),
    ).rejects.toThrow('Akun yang dipilih bukan pengajar.');
  });

  it('404 untuk kelas yang tidak ada', async () => {
    const { service } = buat([]);

    await expect(service.update(KELAS_ID, { title: 'Xxx' })).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('ClassesService.remove — hapus kelas (#42)', () => {
  it('menghapus kelas dan mengembalikan baris yang dihapus dalam { message, data }', async () => {
    const { service } = buat([{ class: kelasSma12, teacherName: 'Budi Santoso' }]);

    const result = await service.remove(KELAS_ID);

    expect(result).toEqual({
      message: 'Kelas berhasil dihapus',
      data: expect.objectContaining({
        id: KELAS_ID,
        title: 'Matematika Persiapan Kelas 12',
        teacherName: 'Budi Santoso',
      }),
    });
  });

  it('404 untuk kelas yang tidak ada', async () => {
    const { db, service } = buat([]);

    await expect(service.remove(KELAS_ID)).rejects.toThrow(NotFoundException);
    expect(db.delete).not.toHaveBeenCalled();
  });
});

describe('ClassesService.findAll — filter daftar kelas (#42)', () => {
  it('mengembalikan semua kelas terurut judul bila tanpa filter', async () => {
    const { service } = buat([
      { class: kelasSma12, teacherName: 'Budi Santoso' },
      {
        class: {
          ...kelasSma12,
          id: '44444444-4444-4444-8444-444444444444',
          title: 'Kelas B',
          teacherId: null,
        },
        teacherName: null,
      },
    ]);

    const rows = await service.findAll();

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: KELAS_ID,
      teacherId: GURU_ID,
      teacherName: 'Budi Santoso',
    });
    expect(rows[1].teacherName).toBeNull();
  });

  it('menolak filter level/grade yang tidak dikenal dengan pesan baku', async () => {
    const { db, service } = buat();

    await expect(service.findAll({ level: 'SMAK' })).rejects.toThrow(
      'Jenjang pendidikan harus salah satu dari SD, SMP, SMA, atau Umum.',
    );
    await expect(service.findAll({ grade: 'Kelas 12' })).rejects.toThrow(
      'Tingkat kelas tidak dikenal.',
    );
    expect(db.select).not.toHaveBeenCalled();
  });

  it('menolak filter teacherId yang bukan uuid dengan 400 (validasi di layanan, bukan hanya DTO)', async () => {
    const { db, service } = buat();

    await expect(
      service.findAll({ teacherId: 'teacher-demo' }),
    ).rejects.toThrow('ID pengajar tidak valid.');
    expect(db.select).not.toHaveBeenCalled();
  });

  it('memasang kondisi filter pada query bila filter dikirim, tanpa `where` bila kosong', async () => {
    const makeDb = () => {
      const where = jest.fn();
      const orderBy = jest.fn().mockResolvedValue([]);
      const builder = {
        from: () => builder,
        leftJoin: () => builder,
        where: (condition: unknown) => {
          where(condition);
          return builder;
        },
        orderBy,
      };
      return { db: { select: jest.fn(() => builder) }, where, orderBy };
    };

    // Tanpa filter: query lurus ke `orderBy`, tidak ada `where` sama sekali.
    const tanpaFilter = makeDb();
    await new ClassesService(tanpaFilter.db as unknown as DrizzleDB).findAll();
    expect(tanpaFilter.where).not.toHaveBeenCalled();

    // Dengan filter: satu `where` berisi seluruh kondisi dan `orderBy` tetap jalan.
    const denganFilter = makeDb();
    await new ClassesService(denganFilter.db as unknown as DrizzleDB).findAll({
      level: 'SMA',
      grade: '12',
      teacherId: GURU_ID,
      q: 'matematika',
    });
    expect(denganFilter.where.mock.calls[0][0]).toBeDefined();
  });
});
