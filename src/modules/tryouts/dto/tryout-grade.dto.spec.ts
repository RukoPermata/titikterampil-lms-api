import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTryoutDto } from './create-tryout.dto';
import { UpdateTryoutDto } from './update-tryout.dto';

const baseTryout = {
  title: 'Tryout Matematika SD',
  level: 'SD',
  grade: '4',
  subject: 'Matematika',
  durationMinutes: 90,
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

describe('Validasi kelas pada DTO tryout (ADR-0002)', () => {
  it('CreateTryoutDto menerima kelas SD 4 dan menolak kelas SD 3', async () => {
    // Kosakata SD adalah 4–6; kelas 1–3 yang ditawarkan halaman admin tryout
    // lms-web bukan kelas sah dan ditolak di sini.
    expect(await errorsOf(CreateTryoutDto, baseTryout)).toEqual([]);
    expect(
      await errorsOf(CreateTryoutDto, { ...baseTryout, grade: 4 }),
    ).toEqual([]);

    expect(
      await errorsOf(CreateTryoutDto, { ...baseTryout, grade: '3' }),
    ).toContain('Tingkat kelas tidak dikenal.');
    expect(
      await errorsOf(CreateTryoutDto, { ...baseTryout, grade: 3 }),
    ).toContain('Tingkat kelas tidak dikenal.');
    expect(
      await errorsOf(CreateTryoutDto, {
        ...baseTryout,
        level: 'SD',
        grade: '12',
      }),
    ).toContain('Pilihan kelas tidak sesuai dengan jenjang.');
  });

  it('UpdateTryoutDto menerima kelas SD 4, menolak SD 3, dan tetap menerima grade yang tidak dikirim', async () => {
    expect(await errorsOf(UpdateTryoutDto, { grade: '4' })).toEqual([]);
    expect(await errorsOf(UpdateTryoutDto, { grade: 5 })).toEqual([]);
    expect(await errorsOf(UpdateTryoutDto, { grade: '3' })).toContain(
      'Tingkat kelas tidak dikenal.',
    );
    expect(await errorsOf(UpdateTryoutDto, { grade: 3 })).toContain(
      'Tingkat kelas tidak dikenal.',
    );

    // `grade` opsional: tidak dikirim berarti tidak diubah.
    expect(await errorsOf(UpdateTryoutDto, { title: 'Judul baru' })).toEqual(
      [],
    );
  });

  it('UpdateTryoutDto menerima grade undefined tanpa dinormalkan menjadi teks kosong', async () => {
    // `@ToGradeText()` membiarkan `undefined` apa adanya supaya `@IsOptional`
    // pada field `grade` tetap berlaku (dulu `undefined` menjadi `''` → 400).
    const dto = plainToInstance(UpdateTryoutDto, { grade: undefined });
    expect(dto.grade).toBeUndefined();
    expect(await validate(dto, { whitelist: true })).toEqual([]);

    // `null` tetap ditolak, walau field-nya opsional.
    expect(await errorsOf(UpdateTryoutDto, { grade: null })).toContain(
      'Tingkat kelas tidak dikenal.',
    );
  });
});
