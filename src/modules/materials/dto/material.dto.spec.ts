import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateMaterialDto } from './create-material.dto';
import { UpdateMaterialDto } from './update-material.dto';

const materiTeks = {
  title: 'Ringkasan Limit Fungsi',
  type: 'text',
  content: 'Limit adalah nilai yang didekati fungsi.',
};

/** Mengumpulkan daftar pesan galat validasi DTO. */
async function errorsOf(
  cls: new () => object,
  plain: Record<string, unknown>,
): Promise<string[]> {
  const dto = plainToInstance(cls, plain);
  const errors = await validate(dto, { whitelist: true });
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('Validasi materi pada DTO materi (#44)', () => {
  it('CreateMaterialDto menerima materi teks, dokumen, dan video yang sah', async () => {
    expect(await errorsOf(CreateMaterialDto, materiTeks)).toEqual([]);
    expect(
      await errorsOf(CreateMaterialDto, {
        title: 'Modul Limit (PDF)',
        type: 'document',
        url: 'https://docs.google.com/document/d/abc',
      }),
    ).toEqual([]);
    expect(
      await errorsOf(CreateMaterialDto, {
        title: 'Video Limit',
        type: 'video',
        url: 'https://www.youtube.com/watch?v=abc',
        content: 'Tonton sampai menit 5.',
        position: 0,
      }),
    ).toEqual([]);
  });

  it('CreateMaterialDto menolak jenis di luar text/document/video dan judul di luar 3–255', async () => {
    for (const type of ['pdf', 'TEXT', 'tautan', '', 7]) {
      expect(
        await errorsOf(CreateMaterialDto, { ...materiTeks, type }),
      ).toContain('Jenis materi harus teks, dokumen, atau tautan video.');
    }
    // Judul di-trim lebih dulu: yang hanya spasi dianggap kosong.
    for (const title of ['ab', '   ', 'x'.repeat(256)]) {
      expect(
        await errorsOf(CreateMaterialDto, { ...materiTeks, title }),
      ).toContain('Judul materi harus 3–255 karakter.');
    }
    expect(
      await errorsOf(CreateMaterialDto, {
        ...materiTeks,
        // 255 karakter setelah di-trim — batas atas masih diterima.
        title: '  ' + 'x'.repeat(255) + '  ',
      }),
    ).toEqual([]);
    expect(
      await errorsOf(CreateMaterialDto, { title: 'Tanpa Jenis' }),
    ).toContain('Jenis materi harus teks, dokumen, atau tautan video.');
  });

  it('CreateMaterialDto menolak position bukan bilangan bulat ≥ 0 dan content/url bukan teks', async () => {
    // `null` dilewati `@IsOptional()` — sama seperti `teacherId` pada kelas:
    // "tidak diisi" dan "diisi kosong" diperlakukan sama oleh DTO kelas (#42).
    // Di atas batas kolom `integer` Postgres (MAX_POSITION) juga ditolak DTO,
    // bukan lolos lalu 500.
    for (const position of [-1, 1.5, '2', 2147483648]) {
      expect(
        await errorsOf(CreateMaterialDto, { ...materiTeks, position }),
      ).toContain('Urutan materi harus berupa bilangan bulat 0 atau lebih.');
    }
    expect(
      await errorsOf(CreateMaterialDto, { ...materiTeks, content: 12 }),
    ).toContain('Isi materi wajib berupa teks.');
    expect(
      await errorsOf(CreateMaterialDto, {
        title: 'Video Limit',
        type: 'video',
        url: 12,
      }),
    ).toContain('Tautan materi wajib berupa teks.');
  });

  it('UpdateMaterialDto menerima PATCH sebagian: judul saja, position saja, atau content/url saja', async () => {
    expect(await errorsOf(UpdateMaterialDto, { title: 'Judul baru' })).toEqual(
      [],
    );
    expect(await errorsOf(UpdateMaterialDto, { position: 3 })).toEqual([]);
    expect(await errorsOf(UpdateMaterialDto, { content: 'Isi baru.' })).toEqual(
      [],
    );
    expect(await errorsOf(UpdateMaterialDto, { type: 'video' })).toEqual([]);
    expect(
      await errorsOf(UpdateMaterialDto, { url: 'https://example.test/x' }),
    ).toEqual([]);
    expect(await errorsOf(UpdateMaterialDto, {})).toEqual([]);
  });

  it('UpdateMaterialDto menolak nilai di luar kosakata yang sama', async () => {
    expect(await errorsOf(UpdateMaterialDto, { type: 'pdf' })).toContain(
      'Jenis materi harus teks, dokumen, atau tautan video.',
    );
    expect(await errorsOf(UpdateMaterialDto, { title: 'ab' })).toContain(
      'Judul materi harus 3–255 karakter.',
    );
    expect(await errorsOf(UpdateMaterialDto, { position: -1 })).toContain(
      'Urutan materi harus berupa bilangan bulat 0 atau lebih.',
    );
  });
});
