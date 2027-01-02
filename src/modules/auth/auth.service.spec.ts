import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { hashSessionToken } from '../../common/auth';
import type { DrizzleDB } from '../../database/database.module';
import { AuthService } from './auth.service';
import type { MailService } from './mail.service';
import { buildOtpEmailTemplate } from './templates/otp-email.template';

const CHALLENGE_ID = '11111111-1111-4111-8111-111111111111';
const EMAIL = 'budi@example.com';
const OTP_CODE = '482910';

function mockSelect(hasil: unknown[]) {
  return {
    from: () => ({ where: () => ({ limit: () => Promise.resolve(hasil) }) }),
  };
}

function mockSelectJoin(hasil: unknown[]) {
  return {
    from: () => ({
      innerJoin: () => ({
        where: () => ({ limit: () => Promise.resolve(hasil) }),
      }),
    }),
  };
}

function createMockMailService(): MailService {
  return {
    sendOtpEmail: jest.fn().mockResolvedValue({ delivery: 'smtp' }),
  } as unknown as MailService;
}

const baseUser = {
  id: 'uuid-user-1', fullname: 'Budi Santoso', email: EMAIL,
  passwordHash: 'rahasia', whatsapp: '081234567890', role: 'student',
  isMember: false, onboardingCompleted: true,
  createdAt: new Date(), updatedAt: new Date(),
};

const dataDaftar = {
  fullname: 'Budi Santoso', email: EMAIL, password: 'Password!123',
  whatsapp: '081234567890', level: 'SMA' as const, grade: '12' as const,
};

const challengeRow = (
  overrides: Record<string, unknown> = {},
  user: unknown = baseUser,
) => ({
  challenge: {
    id: CHALLENGE_ID, userId: baseUser.id,
    codeHash: hashSessionToken(OTP_CODE),
    attempts: 0, maxAttempts: 5,
    expiresAt: new Date(Date.now() + 60_000),
    lastSentAt: new Date(), usedAt: null, ...overrides,
  },
  user,
});

const mockUpdate = () =>
  jest.fn(() => ({
    set: () => ({ where: () => Promise.resolve(undefined) }),
  }));

describe('AuthService', () => {
  it('menolak registrasi jika kelas tidak cocok dengan jenjang', async () => {
    const service = new AuthService(
      {} as unknown as DrizzleDB,
      createMockMailService(),
    );

    await expect(
      service.register({ ...dataDaftar, level: 'SD' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('menolak registrasi jika email sudah terdaftar', async () => {
    const db = {
      select: jest.fn().mockReturnValue(mockSelect([{ id: 'user-1' }])),
    } as unknown as DrizzleDB;
    const service = new AuthService(db, createMockMailService());

    await expect(service.register(dataDaftar)).rejects.toThrow(
      ConflictException,
    );
  });

  it('berhasil mendaftarkan siswa baru, membuat sesi, dan menyembunyikan passwordHash', async () => {
    let hashTersimpan = '';
    const now = new Date();
    const userBaru = {
      id: 'uuid-user-1', fullname: 'Budi Santoso', email: EMAIL,
      passwordHash: 'hash-rahasia', whatsapp: '081234567890',
      role: 'student', isMember: false, onboardingCompleted: false,
      createdAt: now, updatedAt: now,
    };
    const profilBaru = {
      id: 'uuid-profile-1', userId: userBaru.id, level: 'SMA', grade: '12',
      stream: null, readiness: null, studyTargets: [],
      createdAt: now, updatedAt: now,
    };

    const tx = {
      insert: jest
        .fn()
        .mockReturnValueOnce({
          values: jest.fn().mockImplementation((vals: { passwordHash: string }) => {
            hashTersimpan = vals.passwordHash;
            return { returning: jest.fn().mockResolvedValue([userBaru]) };
          }),
        })
        .mockReturnValueOnce({
          values: jest.fn().mockReturnValue({
            returning: jest.fn().mockResolvedValue([profilBaru]),
          }),
        })
        .mockReturnValueOnce({ values: jest.fn().mockResolvedValue(undefined) }),
    };

    const db = {
      select: jest.fn().mockReturnValue(mockSelect([])),
      transaction: jest
        .fn()
        .mockImplementation((cb: (t: typeof tx) => unknown) => cb(tx)),
    } as unknown as DrizzleDB;

    const service = new AuthService(db, createMockMailService());
    const result = await service.register({
      ...dataDaftar,
      email: 'BUDI@Example.com',
    });

    expect(result.sessionToken).toHaveLength(64);
    expect(result.response.status).toBe('success');
    expect(result.response.data.user.email).toBe(EMAIL);
    expect('passwordHash' in result.response.data.user).toBe(false);
    expect(await bcrypt.compare('Password!123', hashTersimpan)).toBe(true);
  });

  it('menolak login jika kata sandi salah', async () => {
    const hash = await bcrypt.hash('Password!123', 4);
    const db = {
      select: jest
        .fn()
        .mockReturnValue(mockSelect([{ ...baseUser, passwordHash: hash }])),
    } as unknown as DrizzleDB;
    const service = new AuthService(db, createMockMailService());

    await expect(
      service.login({ email: EMAIL, password: 'SalahPassword!1' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('login valid mengirim kode OTP 6 digit ke email dan belum menerbitkan sesi penuh', async () => {
    const hash = await bcrypt.hash('Password!123', 4);
    const user = { ...baseUser, passwordHash: hash };
    const tx = {
      update: mockUpdate(),
      insert: jest.fn(() => ({
        values: jest.fn(() => ({
          returning: jest.fn().mockResolvedValue([{ id: CHALLENGE_ID }]),
        })),
      })),
    };
    const db = {
      select: jest.fn().mockReturnValue(mockSelect([user])),
      transaction: jest
        .fn()
        .mockImplementation((cb: (t: typeof tx) => unknown) => cb(tx)),
    } as unknown as DrizzleDB;

    const mailService = createMockMailService();
    const service = new AuthService(db, mailService);
    const result = await service.login({
      email: EMAIL,
      password: 'Password!123',
    });

    expect(result.status).toBe('success');
    expect(result.data.requiresTwoFactor).toBe(true);
    expect(result.data.challengeId).toBe(CHALLENGE_ID);
    const sentArgs = (mailService.sendOtpEmail as jest.Mock).mock.calls[0][0];
    expect(sentArgs.to).toBe(EMAIL);
    expect(sentArgs.code).toMatch(/^\d{6}$/);
  });

  it('verifyTwoFactor menolak kode salah atau kedaluwarsa dan menerbitkan sesi saat kode cocok', async () => {
    // 1. Kode salah -> UnauthorizedException
    const dbWrong = {
      select: jest.fn().mockReturnValue(mockSelectJoin([challengeRow()])),
      update: mockUpdate(),
    } as unknown as DrizzleDB;
    const serviceWrong = new AuthService(dbWrong, createMockMailService());
    await expect(
      serviceWrong.verifyTwoFactor({
        challengeId: CHALLENGE_ID,
        code: '000000',
      }),
    ).rejects.toThrow(UnauthorizedException);

    // 2. Kode kedaluwarsa -> ditolak
    const dbExpired = {
      select: jest.fn().mockReturnValue(
        mockSelectJoin([
          challengeRow({
            expiresAt: new Date(Date.now() - 1000),
            lastSentAt: new Date(Date.now() - 600_000),
          }),
        ]),
      ),
    } as unknown as DrizzleDB;
    const serviceExpired = new AuthService(dbExpired, createMockMailService());
    await expect(
      serviceExpired.verifyTwoFactor({
        challengeId: CHALLENGE_ID,
        code: OTP_CODE,
      }),
    ).rejects.toThrow(UnauthorizedException);

    // 3. Kode valid -> simpan sesi, return sessionToken + user tanpa passwordHash
    const tx = {
      update: mockUpdate(),
      insert: jest.fn(() => ({
        values: jest.fn().mockResolvedValue(undefined),
      })),
    };
    const dbOk = {
      select: jest
        .fn()
        .mockReturnValueOnce(mockSelectJoin([challengeRow()]))
        .mockReturnValueOnce(
          mockSelect([
            {
              id: 'uuid-profile-1', userId: baseUser.id,
              level: 'SMA', grade: '12', stream: 'Saintek',
              readiness: 'Cukup siap', studyTargets: [],
            },
          ]),
        ),
      transaction: jest
        .fn()
        .mockImplementation((cb: (t: typeof tx) => unknown) => cb(tx)),
    } as unknown as DrizzleDB;

    const serviceOk = new AuthService(dbOk, createMockMailService());
    const verified = await serviceOk.verifyTwoFactor({
      challengeId: CHALLENGE_ID,
      code: OTP_CODE,
    });

    expect(verified.sessionToken).toHaveLength(64);
    expect(verified.response.status).toBe('success');
    expect('passwordHash' in verified.response.data.user).toBe(false);
  });

  it('resendTwoFactor menerapkan jeda 60 detik (429) dan mengirim kode baru setelah jeda selesai', async () => {
    const user = { id: 'uuid-user-1', fullname: 'Budi Santoso', email: EMAIL };

    // Baru dikirim 10 detik lalu -> 429 Too Many Requests
    const dbCooldown = {
      select: jest.fn().mockReturnValue(
        mockSelectJoin([
          challengeRow(
            { lastSentAt: new Date(Date.now() - 10_000) },
            user,
          ),
        ]),
      ),
    } as unknown as DrizzleDB;
    const serviceCooldown = new AuthService(
      dbCooldown,
      createMockMailService(),
    );
    const err = await serviceCooldown
      .resendTwoFactor({ challengeId: CHALLENGE_ID })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );

    // Sudah > 60 detik -> kirim ulang berhasil
    const dbReady = {
      select: jest.fn().mockReturnValue(
        mockSelectJoin([
          challengeRow(
            { lastSentAt: new Date(Date.now() - 65_000) },
            user,
          ),
        ]),
      ),
      update: mockUpdate(),
    } as unknown as DrizzleDB;
    const serviceReady = new AuthService(dbReady, createMockMailService());
    const resent = await serviceReady.resendTwoFactor({
      challengeId: CHALLENGE_ID,
    });
    expect(resent.status).toBe('success');
  });

  it('template email HTML melakukan escape nama dan menampilkan kode 6 digit', () => {
    const tpl = buildOtpEmailTemplate({
      fullname: '<b>Kaisar</b>',
      code: '739104',
      expiresMinutes: 5,
    });
    expect(tpl.subject).toContain('739104');
    expect(tpl.html).toContain('&lt;b&gt;Kaisar&lt;/b&gt;');
    expect(tpl.html).toContain('7 3 9 1 0 4');
    expect(tpl.text).toContain('739104');
  });

  it('mengembalikan payload /me sesuai format standar dan mencabut sesi saat logout', async () => {
    const db = {
      update: () => ({
        set: () => ({ where: jest.fn().mockResolvedValue(undefined) }),
      }),
    } as unknown as DrizzleDB;
    const service = new AuthService(db, createMockMailService());
    const me = service.getCurrentUser({
      id: 'uuid-user-1', fullname: 'Budi Santoso', email: EMAIL,
      whatsapp: '081234567890', role: 'student', authProvider: 'local',
      isMember: true, onboardingCompleted: true, level: 'SMA', grade: '12',
      stream: 'Saintek', readiness: 'Sangat siap',
      studyTargets: ['Teknik Informatika - UI'], sessionId: 'session-1',
    });

    expect(me.status).toBe('success');
    expect(me.data.user.isMember).toBe(true);
    expect(me.data.user.onboardingCompleted).toBe(true);
    expect(me.data.profile?.stream).toBe('Saintek');

    const logoutRes = await service.logout('session-1', null);
    expect(logoutRes.status).toBe('success');
  });

  it('/me mengembalikan grade null bila profil belum punya kelas', () => {
    // Kontrak ini disengaja (ADR-0002): tidak ada teks kosong, dan lms-web
    // memakai `profile?.grade || '12'` sebagai gantinya.
    const service = new AuthService(
      {} as unknown as DrizzleDB,
      createMockMailService(),
    );
    const me = service.getCurrentUser({
      id: 'uuid-user-2', fullname: 'Siti Aminah', email: 'siti@example.com',
      whatsapp: null, role: 'student', authProvider: 'local', isMember: false,
      onboardingCompleted: false, level: 'SMA', sessionId: 'session-2',
    });

    expect(me.data.profile?.level).toBe('SMA');
    // `toBeNull` ketat: `toBe(undefined)` atau `''` harus gagal di sini.
    expect(me.data.profile?.grade).toBeNull();
  });
});
