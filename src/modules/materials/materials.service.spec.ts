import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { DrizzleDB } from '../../database/database.module';
import {
  MATERIAL_CONTENT_MESSAGE,
  MATERIAL_URL_MESSAGE,
  normalizeMaterialUrl,
} from './material-rules';
import { MaterialsService } from './materials.service';

const KELAS_ID = '11111111-1111-4111-8111-111111111111';
const MATERI_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GURU_ID = '22222222-2222-4222-8222-222222222222';
const GURU_LAIN_ID = '66666666-6666-4666-8666-666666666666';
const SISWA_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = '55555555-5555-4555-8555-555555555555';

/** Sesi pengajar pemilik kelas (pemanggil `MaterialActor`). */
const GURU = { id: GURU_ID, role: 'teacher' } as const;
/** Sesi pengajar kelas lain. */
const GURU_LAIN = { id: GURU_LAIN_ID, role: 'teacher' } as const;
/** Sesi admin — boleh menulis kelas mana pun. */
const ADMIN = { id: ADMIN_ID, role: 'admin' } as const;

const kelasSma12 = {
  id: KELAS_ID,
  title: 'Matematika Persiapan Kelas 12',
  level: 'SMA',
  grade: '12',
  teacherId: GURU_ID,
  createdAt: new Date('2027-01-02T00:00:00Z'),
  updatedAt: new Date('2027-01-02T00:00:00Z'),
};

const materiTeks = {
  id: MATERI_ID,
  classId: KELAS_ID,
  title: 'Ringkasan Limit Fungsi',
  type: 'text',
  content: 'Limit adalah nilai yang didekati fungsi.',
  url: null,
  position: 0,
  createdBy: GURU_ID,
  createdAt: new Date('2027-01-02T01:00:00Z'),
  updatedAt: new Date('2027-01-02T01:00:00Z'),
};

const materiVideo = {
  ...materiTeks,
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  title: 'Video Limit',
  type: 'video',
  content: null,
  url: 'https://www.youtube.com/watch?v=abc',
  position: 1,
};

/**
 * Builder `select` yang mengembalikan baris per panggilan sesuai urutan.
 * Mendukung rantai `from().where().limit(1)` (requireClass/requireMaterial),
 * `from().where().orderBy()` (findAll), dan `from().where()` yang langsung
 * di-`await` (nextPosition — builder-nya *thenable* seperti builder Drizzle).
 *
 * Kelompok terakhir dipakai ulang bila panggilan melebihi jumlah yang
 * diberikan: tes yang memanggil layanan berulang dalam satu `for` (mis. satu
 * `expect(...).rejects` per jenis materi) tidak perlu mendaftar kelompok
 * baris yang sama berkali-kali.
 */
function selectSequence(...hasil: unknown[][]) {
  const sisa = [...hasil];
  return jest.fn(() => {
    const rows: unknown[] =
      sisa.length > 1 ? (sisa.shift() as unknown[]) : (sisa[0] ?? []);
    const builder = {
      from: () => builder,
      where: () => builder,
      orderBy: jest.fn(() => Promise.resolve(rows)),
      limit: jest.fn(() => Promise.resolve(rows)),
      then: (resolve: (value: unknown[]) => void) => resolve(rows),
    };
    return builder;
  });
}

/**
 * Database palsu untuk `MaterialsService`: `select` mengembalikan baris sesuai
 * urutan panggilan; `insert`/`update` mencatat nilai yang ditulis lalu
 * mengembalikan baris `returning` yang diberikan; `delete` mengembalikan baris
 * `returning` (kosong = baris tidak ditemukan).
 */
function mockDb(...selectResults: unknown[][]) {
  const insertReturning = jest.fn().mockResolvedValue([materiTeks]);
  const insertValues = jest
    .fn()
    .mockReturnValue({ returning: insertReturning });
  const updateReturning = jest.fn().mockResolvedValue([materiTeks]);
  const updateWhere = jest.fn().mockReturnValue({ returning: updateReturning });
  const updateSet = jest.fn().mockReturnValue({ where: updateWhere });
  const deleteWhere = jest.fn().mockResolvedValue([]);
  return {
    db: {
      select: selectSequence(...selectResults),
      insert: jest.fn().mockReturnValue({ values: insertValues }),
      update: jest.fn().mockReturnValue({ set: updateSet }),
      delete: jest.fn().mockReturnValue({ where: deleteWhere }),
    },
    insertValues,
    updateSet,
    deleteWhere,
  };
}

describe('normalizeMaterialUrl — tautan materi hanya http/https (#44)', () => {
  it('menerima tautan http dan https lalu men-trimnya', () => {
    expect(normalizeMaterialUrl('https://docs.google.com/berkas')).toBe(
      'https://docs.google.com/berkas',
    );
    expect(normalizeMaterialUrl('  http://example.test/materi  ')).toBe(
      'http://example.test/materi',
    );
  });

  it('menolak skema lain, alamat relatif, dan teks bukan URL', () => {
    for (const buruk of [
      'javascript:alert(1)',
      ' JavaScript:alert(1) ',
      'data:text/html,<script>alert(1)</script>',
      'ftp://example.test/berkas.pdf',
      '//evil.test/materi',
      'docs.google.com/berkas',
      'https://',
      '',
      '   ',
      null,
      undefined,
      7,
    ]) {
      expect(normalizeMaterialUrl(buruk)).toBeNull();
    }
  });
});

describe('MaterialsService.findAll — materi satu kelas, terurut (#44)', () => {
  it('mengembalikan materi kelas beserta seluruh field tampilan', async () => {
    const { db } = mockDb(
      // requireClass → kelas ada.
      [kelasSma12],
      // findAll → materi, sudah terurut (position, createdAt).
      [materiTeks, materiVideo],
    );
    const service = new MaterialsService(db as unknown as DrizzleDB);

    const rows = await service.findAll(KELAS_ID);

    expect(rows).toEqual([
      {
        id: MATERI_ID,
        classId: KELAS_ID,
        title: 'Ringkasan Limit Fungsi',
        type: 'text',
        content: 'Limit adalah nilai yang didekati fungsi.',
        url: null,
        position: 0,
        createdBy: GURU_ID,
        createdAt: new Date('2027-01-02T01:00:00Z'),
        updatedAt: new Date('2027-01-02T01:00:00Z'),
      },
      expect.objectContaining({
        id: materiVideo.id,
        type: 'video',
        url: 'https://www.youtube.com/watch?v=abc',
        position: 1,
      }),
    ]);
  });

  it('tetap terurut position lalu createdAt lalu id — dua materi ber-position sama memakai cap waktu', async () => {
    const { db } = mockDb([kelasSma12], [materiTeks, materiVideo]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await service.findAll(KELAS_ID);

    // Urutan `orderBy` adalah milik basis data; tes ini memastikan query
    // benar-benar memintanya pada builder yang sama (tiga kunci urut, bukan
    // satu — position, lalu cap waktu, lalu id sebagai pemutus terakhir).
    const orderBy = jest.spyOn(
      (db.select as jest.Mock).mock.results[1].value as {
        orderBy: () => unknown;
      },
      'orderBy',
    );
    expect(orderBy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('kelas kosong mengembalikan daftar kosong, bukan 404', async () => {
    const { db } = mockDb([kelasSma12], []);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    expect(await service.findAll(KELAS_ID)).toEqual([]);
  });

  it('404 untuk kelas yang tidak ada', async () => {
    const { db } = mockDb([]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(service.findAll(KELAS_ID)).rejects.toThrow(NotFoundException);
    // Hanya satu SELECT (requireClass) — tidak ada query materi sebelum kelas
    // diketahui ada.
    expect(db.select).toHaveBeenCalledTimes(1);
  });
});

describe('MaterialsService.create — publikasi materi oleh pengajar pemilik atau admin (#44)', () => {
  it('mempublikasikan materi teks dan menurunkan position dari max + 1', async () => {
    const { db, insertValues } = mockDb(
      // requireWriteAccess → kelas ada, pengajar pemilik.
      [kelasSma12],
      // nextPosition → position materi yang sudah ada di kelas.
      [{ position: 0 }, { position: 2 }],
    );
    const service = new MaterialsService(db as unknown as DrizzleDB);

    const view = await service.create(
      KELAS_ID,
      {
        title: '  Ringkasan Limit Fungsi  ',
        type: 'text',
        content: '  Limit adalah nilai yang didekati fungsi.  ',
      },
      GURU,
    );

    expect(insertValues).toHaveBeenCalledWith({
      classId: KELAS_ID,
      title: 'Ringkasan Limit Fungsi',
      type: 'text',
      content: 'Limit adalah nilai yang didekati fungsi.',
      url: null,
      position: 3,
      createdBy: GURU_ID,
    });
    expect(view).toMatchObject({
      id: MATERI_ID,
      classId: KELAS_ID,
      position: 0,
    });
  });

  it('materi pertama di kelas kosong mendapat position 0', async () => {
    const { db, insertValues } = mockDb([kelasSma12], []);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await service.create(
      KELAS_ID,
      { title: 'Materi Pertama', type: 'text', content: 'Isi materi.' },
      GURU,
    );

    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ position: 0 }),
    );
  });

  it('menerima tautan dokumen dan video http/https, content boleh kosong', async () => {
    for (const [type, url] of [
      ['document', 'https://docs.google.com/document/d/abc'],
      ['video', 'http://www.youtube.com/watch?v=abc'],
    ] as const) {
      const { db, insertValues } = mockDb([kelasSma12], []);
      const service = new MaterialsService(db as unknown as DrizzleDB);

      await service.create(
        KELAS_ID,
        { title: 'Materi Tautan', type, url },
        GURU,
      );

      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({ type, url, content: null }),
      );
    }
  });

  it('position di atas batas kolom integer ditolak 400, bukan 500 dari Postgres', async () => {
    const { db, insertValues } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.create(
        KELAS_ID,
        {
          title: 'Materi Terakhir',
          type: 'text',
          content: 'Isi',
          position: 2147483648,
        } as never,
        GURU,
      ),
    ).rejects.toThrow(
      'Urutan materi harus berupa bilangan bulat 0 atau lebih.',
    );
    expect(insertValues).not.toHaveBeenCalled();
  });

  it('position eksplisit dari klien dipakai apa adanya (tidak dihitung ulang)', async () => {
    const { db, insertValues } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await service.create(
      KELAS_ID,
      {
        title: 'Disisipkan di atas',
        type: 'text',
        content: 'Isi.',
        position: 0,
      },
      GURU,
    );

    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ position: 0 }),
    );
    // Tidak ada SELECT nextPosition: hanya requireWriteAccess.
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it('materi teks tanpa content ditolak 400 tanpa menulis apa pun', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.create(KELAS_ID, { title: 'Materi Kosong', type: 'text' }, GURU),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(KELAS_ID, { title: 'Materi Kosong', type: 'text' }, GURU),
    ).rejects.toThrow(MATERIAL_CONTENT_MESSAGE);
    // Judul/strip spasi saja juga kosong.
    await expect(
      service.create(
        KELAS_ID,
        { title: 'Materi Spasi', type: 'text', content: '   ' },
        GURU,
      ),
    ).rejects.toThrow(MATERIAL_CONTENT_MESSAGE);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('materi dokumen/video tanpa url ditolak 400; url javascript: juga ditolak', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    for (const type of ['document', 'video'] as const) {
      await expect(
        service.create(KELAS_ID, { title: 'Tanpa Tautan', type }, GURU),
      ).rejects.toThrow(MATERIAL_URL_MESSAGE);
      await expect(
        service.create(
          KELAS_ID,
          { title: 'Tautan Jahat', type, url: 'javascript:alert(1)' },
          GURU,
        ),
      ).rejects.toThrow(MATERIAL_URL_MESSAGE);
    }
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('jenis di luar text/document/video ditolak 400', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.create(
        KELAS_ID,
        { title: 'Jenis Aneh', type: 'pdf' as never, content: 'Isi.' },
        GURU,
      ),
    ).rejects.toThrow('Jenis materi harus teks, dokumen, atau tautan video.');
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('pengajar kelas lain ditolak 403 tanpa menulis apa pun', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.create(
        KELAS_ID,
        { title: 'Materi Penjarah', type: 'text', content: 'Isi.' },
        GURU_LAIN,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('kelas tanpa pengajar hanya bisa ditulisi admin', async () => {
    const kelasTanpaPengajar = { ...kelasSma12, teacherId: null };
    const { db } = mockDb([kelasTanpaPengajar], [kelasTanpaPengajar], []);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.create(
        KELAS_ID,
        { title: 'Materi Tanpa Pengajar', type: 'text', content: 'Isi.' },
        GURU,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Admin boleh.
    await expect(
      service.create(
        KELAS_ID,
        { title: 'Materi Tanpa Pengajar', type: 'text', content: 'Isi.' },
        ADMIN,
      ),
    ).resolves.toMatchObject({ id: MATERI_ID });
  });

  it('admin boleh mempublikasikan materi ke kelas pengajar lain', async () => {
    const { db, insertValues } = mockDb([kelasSma12], []);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await service.create(
      KELAS_ID,
      { title: 'Materi Admin', type: 'text', content: 'Isi.' },
      ADMIN,
    );

    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ createdBy: ADMIN_ID, classId: KELAS_ID }),
    );
  });

  it('peserta tidak bisa menulis lewat layanan langsung (403)', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.create(
        KELAS_ID,
        { title: 'Materi Peserta', type: 'text', content: 'Isi.' },
        { id: SISWA_ID, role: 'student' },
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('404 untuk kelas yang tidak ada', async () => {
    const { db } = mockDb([]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.create(
        KELAS_ID,
        { title: 'Materi Kelas Hilang', type: 'text', content: 'Isi.' },
        GURU,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(db.insert).not.toHaveBeenCalled();
  });
});

describe('MaterialsService.update — PATCH sebagian dan urutan (#44)', () => {
  it('mengubah judul dan position tanpa mengirim ulang content/url', async () => {
    const { db, updateSet } = mockDb([kelasSma12], [materiTeks]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    const view = await service.update(
      KELAS_ID,
      MATERI_ID,
      { title: 'Judul Baru', position: 5 },
      GURU,
    );

    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Judul Baru',
        position: 5,
        // Nilai efektif dari baris tersimpan dipertahankan apa adanya.
        type: 'text',
        content: 'Limit adalah nilai yang didekati fungsi.',
        url: null,
      }),
    );
    expect(view).toMatchObject({ id: MATERI_ID });
  });

  it('mengganti jenis text → video menuntut url; tanpa url ditolak 400', async () => {
    const { db } = mockDb([kelasSma12], [materiTeks]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.update(KELAS_ID, MATERI_ID, { type: 'video' }, GURU),
    ).rejects.toThrow(MATERIAL_URL_MESSAGE);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('mengganti jenis video → text menuntut content (nilai efektif baris)', async () => {
    const { db } = mockDb([kelasSma12], [materiVideo]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    // Materi video tidak punya content: pindah ke text ditolak 400...
    await expect(
      service.update(KELAS_ID, MATERI_ID, { type: 'text' }, GURU),
    ).rejects.toThrow(MATERIAL_CONTENT_MESSAGE);

    // ...kecuali content ikut dikirim di PATCH yang sama.
    const { db: db2, updateSet } = mockDb([kelasSma12], [materiVideo]);
    const service2 = new MaterialsService(db2 as unknown as DrizzleDB);
    await service2.update(
      KELAS_ID,
      MATERI_ID,
      { type: 'text', content: 'Isi baru.' },
      GURU,
    );
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'text',
        content: 'Isi baru.',
        url: null,
      }),
    );
  });

  it('menolak url javascript: pada PATCH dan url kosong untuk video', async () => {
    const { db } = mockDb(
      [kelasSma12],
      [materiVideo],
      [kelasSma12],
      [materiVideo],
    );
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.update(KELAS_ID, MATERI_ID, { url: 'javascript:alert(1)' }, GURU),
    ).rejects.toThrow(MATERIAL_URL_MESSAGE);
    await expect(
      service.update(KELAS_ID, MATERI_ID, { url: '   ' }, GURU),
    ).rejects.toThrow(MATERIAL_URL_MESSAGE);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('position negatif atau pecahan ditolak 400', async () => {
    const { db } = mockDb(
      [kelasSma12],
      [materiTeks],
      [kelasSma12],
      [materiTeks],
      [kelasSma12],
      [materiTeks],
    );
    const service = new MaterialsService(db as unknown as DrizzleDB);

    for (const position of [-1, 1.5, Number.NaN]) {
      await expect(
        service.update(KELAS_ID, MATERI_ID, { position }, GURU),
      ).rejects.toThrow(
        'Urutan materi harus berupa bilangan bulat 0 atau lebih.',
      );
    }
    expect(db.update).not.toHaveBeenCalled();
  });

  it('pengajar kelas lain ditolak 403; admin boleh', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.update(
        KELAS_ID,
        MATERI_ID,
        { title: 'Judul Penjarah' },
        GURU_LAIN,
      ),
    ).rejects.toThrow(ForbiddenException);
    // requireWriteAccess sudah menolak sebelum materi dibaca: hanya satu SELECT.
    expect(db.select).toHaveBeenCalledTimes(1);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('materi yang bukan milik kelas di URL dijawab 404', async () => {
    const { db } = mockDb([kelasSma12], []);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.update(KELAS_ID, MATERI_ID, { title: 'Judul Baru' }, GURU),
    ).rejects.toThrow(NotFoundException);
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe('MaterialsService.remove — hapus materi kelas (#44)', () => {
  it('menghapus materi dan mengembalikan { message, data }', async () => {
    const { db, deleteWhere } = mockDb([kelasSma12], [materiTeks]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    const result = await service.remove(KELAS_ID, MATERI_ID, GURU);

    expect(deleteWhere).toHaveBeenCalled();
    expect(result).toEqual({
      message: 'Materi berhasil dihapus',
      data: {
        id: MATERI_ID,
        classId: KELAS_ID,
        title: 'Ringkasan Limit Fungsi',
        type: 'text',
        content: 'Limit adalah nilai yang didekati fungsi.',
        url: null,
        position: 0,
        createdBy: GURU_ID,
        createdAt: new Date('2027-01-02T01:00:00Z'),
        updatedAt: new Date('2027-01-02T01:00:00Z'),
      },
    });
  });

  it('materi yang tidak ada → 404 tanpa menghapus apa pun', async () => {
    const { db } = mockDb([kelasSma12], []);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(service.remove(KELAS_ID, MATERI_ID, GURU)).rejects.toThrow(
      'Materi dengan ID aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa tidak ditemukan.',
    );
    expect(db.delete).not.toHaveBeenCalled();
  });

  it('pengajar kelas lain ditolak 403 tanpa menghapus; admin boleh', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    await expect(
      service.remove(KELAS_ID, MATERI_ID, GURU_LAIN),
    ).rejects.toThrow(ForbiddenException);
    expect(db.delete).not.toHaveBeenCalled();

    const { db: dbAdmin } = mockDb([kelasSma12], [materiVideo]);
    const serviceAdmin = new MaterialsService(dbAdmin as unknown as DrizzleDB);
    await expect(
      serviceAdmin.remove(KELAS_ID, MATERI_ID, ADMIN),
    ).resolves.toMatchObject({ message: 'Materi berhasil dihapus' });
  });
});
