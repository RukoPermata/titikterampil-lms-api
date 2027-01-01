import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GRADES } from '../../../common/grades';
import { OnboardingDto } from './onboarding.dto';
import { RegisterDto } from './register.dto';
import { UpdateProfileDto } from './update-profile.dto';

const baseRegister = {
  fullname: 'Budi Santoso',
  email: 'budi@example.com',
  password: 'Password!123',
  whatsapp: '081234567890',
  level: 'SMA',
  grade: '12',
};

const baseUpdate = {
  fullname: 'Budi Santoso',
  whatsapp: '081234567890',
  level: 'SMA',
  grade: '12',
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

describe('Validasi DTO jenjang dan kelas', () => {
  it('RegisterDto menerima kelas baku yang cocok dengan jenjang', async () => {
    expect(await errorsOf(RegisterDto, baseRegister)).toEqual([]);
    expect(
      await errorsOf(RegisterDto, {
        ...baseRegister,
        level: 'SMA',
        grade: 'Gap Year',
      }),
    ).toEqual([]);
    expect(
      await errorsOf(RegisterDto, {
        ...baseRegister,
        level: 'SD',
        grade: '4',
      }),
    ).toEqual([]);
  });

  it('RegisterDto menolak kelas di luar daftar baku dan kelas yang tidak cocok dengan jenjang', async () => {
    for (const grade of ['13', 'Alumni', '', 'gap year', 'Kelas 12']) {
      expect(await errorsOf(RegisterDto, { ...baseRegister, grade })).toContain(
        'Tingkat kelas tidak dikenal.',
      );
    }

    expect(
      await errorsOf(RegisterDto, {
        ...baseRegister,
        level: 'SD',
        grade: '12',
      }),
    ).toContain('Pilihan kelas tidak sesuai dengan jenjang.');
    expect(
      await errorsOf(RegisterDto, {
        ...baseRegister,
        level: 'Umum',
        grade: '12',
      }),
    ).toContain('Pilihan kelas tidak sesuai dengan jenjang.');
  });

  it('UpdateProfileDto menolak kelas yang tidak dikenal dan wajib mengisi jenjang', async () => {
    expect(await errorsOf(UpdateProfileDto, baseUpdate)).toEqual([]);
    expect(
      await errorsOf(UpdateProfileDto, { ...baseUpdate, grade: '13' }),
    ).toContain('Tingkat kelas tidak dikenal.');
    expect(
      await errorsOf(UpdateProfileDto, {
        fullname: 'Budi',
        whatsapp: '081234567890',
        grade: '12',
      }),
    ).not.toEqual([]);
  });

  it('OnboardingDto menerima setiap kelas baku dan menolak kelas yang tidak dikenal', async () => {
    for (const grade of GRADES) {
      expect(await errorsOf(OnboardingDto, { grade })).toEqual([]);
    }
    expect(await errorsOf(OnboardingDto, { grade: '13' })).toContain(
      'Tingkat kelas tidak dikenal.',
    );
    expect(
      await errorsOf(OnboardingDto, { grade: '12', level: 'SD' }),
    ).toContain('Pilihan kelas tidak sesuai dengan jenjang.');
  });

  it('angka dari klien diterima sebagai teks kelas baku di ketiga DTO auth', async () => {
    // Klien boleh mengirim `grade: 12` (angka); setelah `@ToGradeText` nilainya
    // menjadi '12' dan lolos validasi.
    const register = plainToInstance(RegisterDto, {
      ...baseRegister,
      grade: 12,
    });
    expect(await validate(register, { whitelist: true })).toEqual([]);
    expect(register.grade).toBe('12');

    const update = plainToInstance(UpdateProfileDto, {
      ...baseUpdate,
      grade: 12,
    });
    expect(await validate(update, { whitelist: true })).toEqual([]);
    expect(update.grade).toBe('12');

    const onboarding = plainToInstance(OnboardingDto, { grade: 10 });
    expect(await validate(onboarding, { whitelist: true })).toEqual([]);
    expect(onboarding.grade).toBe('10');
  });

  it('angka yang tidak ada di kosakata tetap ditolak dengan pesan kelas tidak dikenal', async () => {
    // SD 1–3 bukan bagian kosakata (SD hanya 4–6), jadi angka 3 bukan kelas sah.
    for (const grade of [3, 1, 13, 200]) {
      expect(await errorsOf(RegisterDto, { ...baseRegister, grade })).toContain(
        'Tingkat kelas tidak dikenal.',
      );
      expect(await errorsOf(OnboardingDto, { grade, level: 'SD' })).toContain(
        'Tingkat kelas tidak dikenal.',
      );
    }

    // `null` dinormalkan menjadi teks kosong, yang juga bukan kelas sah.
    expect(
      await errorsOf(RegisterDto, { ...baseRegister, grade: null }),
    ).toContain('Tingkat kelas tidak dikenal.');
  });

  it('grade undefined tetap undefined sehingga opsionalitas OnboardingDto tidak rusak', async () => {
    // `@ToGradeText()` hanya menormalkan nilai yang ada: `undefined` dibiarkan
    // `undefined` supaya `@IsOptional` tetap melewati field `grade`.
    const dto = plainToInstance(OnboardingDto, { grade: undefined });
    expect(dto.grade).toBeUndefined();
    expect(await validate(dto, { whitelist: true })).toEqual([]);

    // Body kosong dan `null` tetap berbeda: `null` dinormalkan menjadi `''`
    // lalu ditolak `@IsIn(GRADES)`, walau `@IsOptional` ada di field itu.
    expect(await errorsOf(OnboardingDto, {})).toEqual([]);
    expect(await errorsOf(OnboardingDto, { grade: null })).toContain(
      'Tingkat kelas tidak dikenal.',
    );
  });

  it('@ToGradeText tidak menyentuh field lain selain grade', async () => {
    // `level` adalah string enum; angka 12 di sana tidak boleh diubah menjadi
    // '12' oleh dekorator milik `grade`, dan harus ditolak oleh `@IsIn`.
    const dto = plainToInstance(OnboardingDto, { level: 12, grade: 12 });
    expect(dto.level).toBe(12 as unknown as string);
    expect(dto.grade).toBe('12');
    expect(await errorsOf(OnboardingDto, { level: 12, grade: 12 })).toContain(
      'Jenjang pendidikan harus salah satu dari SD, SMP, SMA, atau Umum.',
    );
  });

  it('kelas SD 3 ditolak sedangkan SD 4 diterima', async () => {
    // Kosakata SD adalah 4–6 (`GRADES_BY_LEVEL`), jadi
    // kelas 1–3 yang ditawarkan halaman admin tryout lms-web ditolak di sini.
    expect(
      await errorsOf(RegisterDto, { ...baseRegister, level: 'SD', grade: '3' }),
    ).toContain('Tingkat kelas tidak dikenal.');
    expect(
      await errorsOf(RegisterDto, { ...baseRegister, level: 'SD', grade: 3 }),
    ).toContain('Tingkat kelas tidak dikenal.');
    expect(
      await errorsOf(RegisterDto, { ...baseRegister, level: 'SD', grade: '4' }),
    ).toEqual([]);
  });
});
