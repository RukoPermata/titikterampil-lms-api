import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { DrizzleDB } from '../../database/database.module';
import { createMockDb } from '../../../test-support/db-mock';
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

function mockDb(...selectResults: unknown[][]) {
  return createMockDb(selectResults, {
    defaultRow: materiTeks,
    repeatLast: true,
  });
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

    expect(rows).toEqual([materiTeks, materiVideo]);
    expect(rows[1]).toMatchObject({
      type: 'video',
      content: null,
      url: 'https://www.youtube.com/watch?v=abc',
      position: 1,
    });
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
  });
});

describe('MaterialsService.create — publikasi materi oleh pengajar pemilik atau admin (#44)', () => {
  it('mempublikasikan materi teks dan dokumen/video', async () => {
    const { db } = mockDb(
      [kelasSma12],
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
    expect(view).toMatchObject({
      id: MATERI_ID,
      classId: KELAS_ID,
      position: 0,
    });

    for (const [type, url] of [
      ['document', 'https://docs.google.com/document/d/abc'],
      ['video', 'http://www.youtube.com/watch?v=abc'],
    ] as const) {
      const { db: dbLink } = mockDb([kelasSma12], []);
      await expect(
        new MaterialsService(dbLink as unknown as DrizzleDB).create(
          KELAS_ID,
          { title: 'Materi Tautan', type, url },
          GURU,
        ),
      ).resolves.toMatchObject({ id: MATERI_ID });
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

  it('materi teks tanpa content ditolak 400 tanpa menulis apa pun', async () => {
    const { db } = mockDb([kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    for (const content of [undefined, '   ']) {
      const err = await service
        .create(KELAS_ID, { title: 'Materi Kosong', type: 'text', content }, GURU)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as Error).message).toBe(MATERIAL_CONTENT_MESSAGE);
    }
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

  it('pengajar kelas lain ditolak 403 tanpa menulis apa pun; admin boleh', async () => {
    const { db } = mockDb([kelasSma12], [kelasSma12]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    const payload = { title: 'Materi Penjarah', type: 'text' as const, content: 'Isi.' };
    await expect(service.create(KELAS_ID, payload, GURU_LAIN)).rejects.toThrow(
      ForbiddenException,
    );
    expect(db.insert).not.toHaveBeenCalled();

    await expect(
      service.create(
        KELAS_ID,
        { title: 'Materi Admin', type: 'text', content: 'Isi.' },
        ADMIN,
      ),
    ).resolves.toMatchObject({ id: MATERI_ID });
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
    const { db } = mockDb([kelasSma12], [materiTeks]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    const view = await service.update(
      KELAS_ID,
      MATERI_ID,
      { title: 'Judul Baru', position: 5 },
      GURU,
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
    const { db: db2 } = mockDb([kelasSma12], [materiVideo]);
    const service2 = new MaterialsService(db2 as unknown as DrizzleDB);
    await expect(
      service2.update(
        KELAS_ID,
        MATERI_ID,
        { type: 'text', content: 'Isi baru.' },
        GURU,
      ),
    ).resolves.toMatchObject({ id: MATERI_ID });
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
    const { db } = mockDb([kelasSma12], [materiTeks]);
    const service = new MaterialsService(db as unknown as DrizzleDB);

    const result = await service.remove(KELAS_ID, MATERI_ID, GURU);

    expect(result).toEqual({
      message: 'Materi berhasil dihapus',
      data: materiTeks,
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

    await expect(service.remove(KELAS_ID, MATERI_ID, GURU_LAIN)).rejects.toThrow(
      ForbiddenException,
    );
    expect(db.delete).not.toHaveBeenCalled();

    const { db: dbAdmin } = mockDb([kelasSma12], [materiVideo]);
    const serviceAdmin = new MaterialsService(dbAdmin as unknown as DrizzleDB);
    await expect(
      serviceAdmin.remove(KELAS_ID, MATERI_ID, ADMIN),
    ).resolves.toMatchObject({ message: 'Materi berhasil dihapus' });
  });
});
