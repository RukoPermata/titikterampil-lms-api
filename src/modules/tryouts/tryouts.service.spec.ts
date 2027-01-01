import { BadRequestException } from '@nestjs/common';
import type { DrizzleDB } from '../../database/database.module';
import { TryoutsService } from './tryouts.service';

/**
 * Mock DrizzleDB minimum untuk `TryoutsService.update`: `select` mengembalikan
 * baris tryout yang sudah ada dan `update` mengembalikan baris hasil update.
 * @param existing Baris tryout tersimpan yang dikembalikan `findOne`.
 */
function mockDbFor(existing: Record<string, unknown>) {
  const updateSet = jest.fn().mockReturnValue({
    where: jest.fn().mockReturnValue({
      returning: jest.fn().mockResolvedValue([existing]),
    }),
  });
  return {
    select: jest.fn().mockReturnValue({
      from: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnValue({
          limit: jest.fn().mockResolvedValue([existing]),
        }),
      }),
    }),
    update: jest.fn().mockReturnValue({ set: updateSet }),
    updateSet,
  };
}

const sdTryout = {
  id: 1,
  title: 'Tryout Matematika SD',
  level: 'SD',
  grade: '4',
  subject: 'Matematika',
  durationMinutes: 90,
  price: 0,
  isFree: true,
  status: 'draft',
};

describe('TryoutsService — validasi pasangan jenjang-kelas saat PATCH (ADR-0002)', () => {
  it('menolak PATCH grade yang tidak cocok dengan jenjang baris tersimpan', async () => {
    // `UpdateTryoutDto` punya `level` dan `grade` opsional, jadi
    // `@IsGradeForLevel` meloloskan `{ "grade": "12" }` (level tidak dikirim).
    // Layanan harus memeriksa pasangan efektif terhadap baris tersimpan.
    const db = mockDbFor(sdTryout);
    const service = new TryoutsService(db as unknown as DrizzleDB);

    await expect(service.update(1, { grade: '12' as never })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update(1, { grade: '12' as never })).rejects.toThrow(
      'Pilihan kelas tidak sesuai dengan jenjang.',
    );
    // Tidak menulis apa pun bila pasangan tidak cocok.
    expect(db.update).not.toHaveBeenCalled();

    // Menolak juga bila `level` dikirim tanpa `grade` dan tidak cocok dengan
    // kelas tersimpan (baris SD 4 diubah jenjangnya ke SMA).
    await expect(service.update(1, { level: 'SMA' as never })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('menerima PATCH yang menghasilkan pasangan cocok dan PATCH tanpa level/grade', async () => {
    const db = mockDbFor(sdTryout);
    const service = new TryoutsService(db as unknown as DrizzleDB);

    // Jenjang dan kelas sama-sama dikirim dan cocok.
    await expect(
      service.update(1, { level: 'SMA' as never, grade: '12' as never }),
    ).resolves.toBeDefined();
    // Hanya kelas: SD 4 → SD 5, cocok dengan jenjang tersimpan.
    await expect(
      service.update(1, { grade: '5' as never }),
    ).resolves.toBeDefined();
    // PATCH biasa tanpa level/grade tidak terpengaruh pemeriksaan pasangan.
    await expect(
      service.update(1, { title: 'Judul baru' }),
    ).resolves.toBeDefined();
  });
});
