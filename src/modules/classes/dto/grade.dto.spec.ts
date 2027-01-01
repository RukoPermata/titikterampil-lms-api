import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateClassDto } from './create-class.dto';
import { QueryClassesDto } from './query-classes.dto';
import { UpdateClassDto } from './update-class.dto';

const baseClass = {
  title: 'Matematika Persiapan Kelas 12',
  level: 'SMA',
  grade: '12',
};

const GURU_ID = '22222222-2222-4222-8222-222222222222';

/** Mengumpulkan daftar pesan galat validasi DTO. */
async function errorsOf(
  cls: new () => object,
  plain: Record<string, unknown>,
): Promise<string[]> {
  const dto = plainToInstance(cls, plain);
  const errors = await validate(dto, { whitelist: true });
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('Validasi kelas pada DTO kelas (#42)', () => {
  it('CreateClassDto menerima kelas baku yang cocok dengan jenjangnya', async () => {
    expect(await errorsOf(CreateClassDto, baseClass)).toEqual([]);
    expect(
      await errorsOf(CreateClassDto, { ...baseClass, level: 'SD', grade: '4' }),
    ).toEqual([]);
    expect(
      await errorsOf(CreateClassDto, {
        ...baseClass,
        level: 'SMA',
        grade: 'Gap Year',
      }),
    ).toEqual([]);
    expect(
      await errorsOf(CreateClassDto, {
        ...baseClass,
        level: 'Umum',
        grade: 'Umum',
      }),
    ).toEqual([]);
    // Angka `12` dari klien diterima sebagai `'12'` (ADR-0002).
    expect(await errorsOf(CreateClassDto, { ...baseClass, grade: 12 })).toEqual(
      [],
    );
    // Pengajar boleh disebut sebagai uuid.
    expect(
      await errorsOf(CreateClassDto, { ...baseClass, teacherId: GURU_ID }),
    ).toEqual([]);
  });

  it('CreateClassDto menolak kelas yang tidak cocok dengan jenjangnya dan kosakata di luar GRADES', async () => {
    expect(
      await errorsOf(CreateClassDto, {
        ...baseClass,
        level: 'SD',
        grade: '12',
      }),
    ).toContain('Pilihan kelas tidak sesuai dengan jenjang.');
    expect(
      await errorsOf(CreateClassDto, {
        ...baseClass,
        level: 'SMP',
        grade: '4',
      }),
    ).toContain('Pilihan kelas tidak sesuai dengan jenjang.');

    for (const grade of ['13', 'Alumni', '', 'gap year', 'Kelas 12']) {
      expect(await errorsOf(CreateClassDto, { ...baseClass, grade })).toContain(
        'Tingkat kelas tidak dikenal.',
      );
    }
    // Jenjang di luar enum ditolak dengan pesan jenjang baku.
    expect(
      await errorsOf(CreateClassDto, { ...baseClass, level: 'SMAK' }),
    ).toContain(
      'Jenjang pendidikan harus salah satu dari SD, SMP, SMA, atau Umum.',
    );
  });

  it('CreateClassDto menolak teacherId yang bukan uuid dan nama kelas yang terlalu pendek', async () => {
    expect(
      await errorsOf(CreateClassDto, {
        ...baseClass,
        teacherId: 'teacher-demo',
      }),
    ).toContain('ID pengajar tidak valid.');
    expect(
      await errorsOf(CreateClassDto, { ...baseClass, title: 'ab' }),
    ).toContain('Nama kelas harus 3–255 karakter.');
    // Nama yang hanya berisi spasi ditolak setelah di-trim.
    expect(
      await errorsOf(CreateClassDto, { ...baseClass, title: '   ' }),
    ).toContain('Nama kelas harus 3–255 karakter.');
  });

  it('UpdateClassDto menerima PATCH sebagian dan teacherId null untuk melepas pengajar', async () => {
    expect(await errorsOf(UpdateClassDto, { title: 'Judul baru' })).toEqual([]);
    expect(await errorsOf(UpdateClassDto, { teacherId: null })).toEqual([]);
    expect(await errorsOf(UpdateClassDto, { teacherId: GURU_ID })).toEqual([]);
    expect(await errorsOf(UpdateClassDto, { grade: 5 })).toEqual([]);
    expect(await errorsOf(UpdateClassDto, { grade: '12' })).toEqual([]);
    // Hanya level/grade: DTO meloloskan (pasangan efektif diperiksa layanan).
    expect(await errorsOf(UpdateClassDto, { level: 'SMA' })).toEqual([]);
    // Kosakata di luar GRADES dan uuid palsu tetap ditolak DTO.
    expect(await errorsOf(UpdateClassDto, { grade: '13' })).toContain(
      'Tingkat kelas tidak dikenal.',
    );
    expect(
      await errorsOf(UpdateClassDto, { teacherId: 'teacher-demo' }),
    ).toContain('ID pengajar tidak valid.');
  });

  it('QueryClassesDto memvalidasi filter level/grade/teacherId', async () => {
    expect(await errorsOf(QueryClassesDto, {})).toEqual([]);
    expect(
      await errorsOf(QueryClassesDto, {
        level: 'SMA',
        grade: 12,
        teacherId: GURU_ID,
        q: 'matematika',
      }),
    ).toEqual([]);
    expect(await errorsOf(QueryClassesDto, { level: 'SMAK' })).toContain(
      'Jenjang pendidikan harus salah satu dari SD, SMP, SMA, atau Umum.',
    );
    expect(await errorsOf(QueryClassesDto, { grade: 'Kelas 12' })).toContain(
      'Tingkat kelas tidak dikenal.',
    );
    expect(
      await errorsOf(QueryClassesDto, { teacherId: 'teacher-demo' }),
    ).toContain('ID pengajar tidak valid.');
  });
});
