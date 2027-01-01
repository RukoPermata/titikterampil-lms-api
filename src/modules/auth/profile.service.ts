import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { AuthenticatedUser } from '../../common/auth';
import { type EducationLevel, type Grade, toGrade } from '../../common/grades';
import { DRIZZLE_DB } from '../../database/database.constants';
import type { DrizzleDB } from '../../database/database.module';
import {
  type StudentProfile,
  studentProfilesTable,
  type User,
  usersTable,
} from '../../database/schema';
import { OnboardingDto } from './dto/onboarding.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

/**
 * Memastikan pasangan jenjang pendidikan dan tingkat kelas konsisten dan
 * mengembalikan kelas dalam penulisan bakunya.
 *
 * Penormaan di sini ada untuk nilai lama yang datang dari sesi
 * (`authUser.grade`, snapshot sebelum enum): nilai seperti itu bisa belum
 * berpenulisan baku, dan kelas yang tidak bisa dinormalkan tetap ditolak. Nilai
 * dari DTO tidak perlu dinormalkan di sini — DTO hanya meloloskan penulisan
 * baku lewat `@IsIn(GRADES)`, jadi bagi DTO `toGrade` hanya memeriksa
 * kesesuaian jenjang-kelas.
 * @param level Jenjang pendidikan.
 * @param grade Kelas, boleh dalam penulisan lama ("Kelas 12"); dinormalkan.
 */
export function validasiJenjangKelas(
  level: EducationLevel,
  grade: unknown,
): Grade {
  const baku = toGrade(level, grade);
  if (!baku) {
    throw new BadRequestException(
      `Pilihan kelas ${String(grade)} tidak sesuai dengan jenjang ${level}.`,
    );
  }
  return baku;
}

/** Menghapus field passwordHash sebelum data user dikirim ke klien. */
export function hapusPasswordHash(user: User) {
  const { passwordHash: _passwordHash, ...dataAman } = user;
  return dataAman;
}

/**
 * Layanan pengelolaan personalisasi awal (onboarding) dan profil peserta (Layar 05 & 15).
 */
@Injectable()
export class ProfileService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  async saveOnboarding(authUser: AuthenticatedUser, dto: OnboardingDto) {
    const targetLevel: EducationLevel = dto.level ?? authUser.level ?? 'SMA';
    // Kelas pada sesi bisa berupa nilai lama, jadi `validasiJenjangKelas`
    // mengembalikan penulisan bakunya sebelum disimpan.
    const targetGrade = validasiJenjangKelas(
      targetLevel,
      dto.grade ?? authUser.grade ?? '12',
    );

    const studyTargets = this.bersihkanTargetStudi(
      dto.studyTargets,
      targetLevel,
    );
    const cleanedWa = dto.whatsapp
      ? dto.whatsapp.trim().replace(/[\s-]/g, '')
      : undefined;
    const now = new Date();

    const hasil = await this.db.transaction(async (tx) => {
      const [updatedUser] = await tx
        .update(usersTable)
        .set({
          ...(cleanedWa ? { whatsapp: cleanedWa } : {}),
          onboardingCompleted: true,
          updatedAt: now,
        })
        .where(eq(usersTable.id, authUser.id))
        .returning();

      const [existingProfile] = await tx
        .select()
        .from(studentProfilesTable)
        .where(eq(studentProfilesTable.userId, authUser.id))
        .limit(1);

      let savedProfile: StudentProfile;
      if (existingProfile) {
        const [updatedProfile] = await tx
          .update(studentProfilesTable)
          .set({
            level: targetLevel,
            grade: targetGrade,
            stream: dto.stream ?? existingProfile.stream,
            readiness: dto.readiness ?? existingProfile.readiness,
            studyTargets:
              dto.studyTargets !== undefined
                ? studyTargets
                : existingProfile.studyTargets,
            updatedAt: now,
          })
          .where(eq(studentProfilesTable.userId, authUser.id))
          .returning();
        savedProfile = updatedProfile;
      } else {
        const [insertedProfile] = await tx
          .insert(studentProfilesTable)
          .values({
            userId: authUser.id,
            level: targetLevel,
            grade: targetGrade,
            stream: dto.stream ?? null,
            readiness: dto.readiness ?? null,
            studyTargets,
          })
          .returning();
        savedProfile = insertedProfile;
      }

      return { user: updatedUser, profile: savedProfile };
    });

    return {
      status: 'success',
      message: 'Personalisasi awal berhasil disimpan.',
      data: {
        user: hapusPasswordHash(hasil.user),
        profile: hasil.profile,
      },
    };
  }

  async updateProfile(authUser: AuthenticatedUser, dto: UpdateProfileDto) {
    const grade = validasiJenjangKelas(dto.level, dto.grade);

    const studyTargets = this.bersihkanTargetStudi(dto.studyTargets, dto.level);
    const cleanedWa = dto.whatsapp.trim().replace(/[\s-]/g, '');
    const now = new Date();

    const hasil = await this.db.transaction(async (tx) => {
      const [updatedUser] = await tx
        .update(usersTable)
        .set({
          fullname: dto.fullname.trim(),
          whatsapp: cleanedWa,
          updatedAt: now,
        })
        .where(eq(usersTable.id, authUser.id))
        .returning();

      let savedProfile: StudentProfile | null = null;
      if (authUser.role === 'student') {
        const [existingProfile] = await tx
          .select()
          .from(studentProfilesTable)
          .where(eq(studentProfilesTable.userId, authUser.id))
          .limit(1);

        if (existingProfile) {
          const [updatedProfile] = await tx
            .update(studentProfilesTable)
            .set({
              level: dto.level,
              grade,
              stream: dto.stream ?? existingProfile.stream,
              readiness: dto.readiness ?? existingProfile.readiness,
              studyTargets:
                dto.studyTargets !== undefined
                  ? studyTargets
                  : existingProfile.studyTargets,
              updatedAt: now,
            })
            .where(eq(studentProfilesTable.userId, authUser.id))
            .returning();
          savedProfile = updatedProfile;
        } else {
          const [insertedProfile] = await tx
            .insert(studentProfilesTable)
            .values({
              userId: authUser.id,
              level: dto.level,
              grade,
              stream: dto.stream ?? null,
              readiness: dto.readiness ?? null,
              studyTargets,
            })
            .returning();
          savedProfile = insertedProfile;
        }
      }

      return { user: updatedUser, profile: savedProfile };
    });

    return {
      status: 'success',
      message: 'Profil siswa berhasil diperbarui.',
      data: {
        user: hapusPasswordHash(hasil.user),
        profile: hasil.profile,
      },
    };
  }

  private bersihkanTargetStudi(
    targets: string[] | undefined,
    level: EducationLevel,
  ): string[] {
    if (!Array.isArray(targets)) return [];
    const cleaned = targets.map((t) => String(t ?? '').trim()).filter(Boolean);
    if (cleaned.length > 3) {
      throw new BadRequestException(
        'Maksimal 3 target program studi yang diperbolehkan.',
      );
    }
    if (level !== 'SMA' && level !== 'Umum') {
      return [];
    }
    return cleaned;
  }
}
