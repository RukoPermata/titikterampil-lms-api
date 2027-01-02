import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import {
  AuthGuard,
  hashSessionToken,
  RolesGuard,
  SessionAuthMiddleware,
} from './common/auth';
import { DRIZZLE_DB } from './database/database.constants';
import { AssignmentsController } from './modules/assignments/assignments.controller';
import { AssignmentsService } from './modules/assignments/assignments.service';
import { ClassAssignmentsController } from './modules/assignments/class-assignments.controller';
import { AuthController } from './modules/auth/auth.controller';
import { AuthService } from './modules/auth/auth.service';
import { GoogleOAuthService } from './modules/auth/google-oauth.service';
import { ProfileService } from './modules/auth/profile.service';
import { CbtController } from './modules/cbt/cbt.controller';
import { CbtService } from './modules/cbt/cbt.service';
import { ClassesController } from './modules/classes/classes.controller';
import { ClassesService } from './modules/classes/classes.service';
import { GradingController } from './modules/grading/grading.controller';
import { GradingService } from './modules/grading/grading.service';
import { MaterialsController } from './modules/materials/materials.controller';
import { MaterialsService } from './modules/materials/materials.service';
import { PaymentsController } from './modules/payments/payments.controller';
import { PaymentsService } from './modules/payments/payments.service';
import { TransactionsController } from './modules/payments/transactions.controller';
import { TransactionsService } from './modules/payments/transactions.service';
import { VouchersController } from './modules/payments/vouchers.controller';
import { VouchersService } from './modules/payments/vouchers.service';
import { QuestionsController } from './modules/questions/questions.controller';
import { QuestionsService } from './modules/questions/questions.service';
import { ClassResultsController } from './modules/results/results.controller';
import { ResultsService } from './modules/results/results.service';
import { TeacherClassesController } from './modules/results/teacher-classes.controller';
import { TryoutsController } from './modules/tryouts/tryouts.controller';
import { TryoutsService } from './modules/tryouts/tryouts.service';
import { AdminSummaryController } from './modules/users/admin-summary.controller';
import { UsersController } from './modules/users/users.controller';
import { UsersService } from './modules/users/users.service';

/**
 * Membuat mock DrizzleDB minimum untuk middleware sesi: setiap query sesi mengembalikan
 * baris yang cocok dengan hash token yang dicari (atau kosong bila token tidak dikenal).
 */
function fakeDb(rowsByHash: Map<string, Record<string, unknown>>) {
  const findHash = (condition: unknown): string | null => {
    const texts: string[] = [];
    const seen = new Set<unknown>();
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) return node.forEach(walk);
      for (const value of Object.values(node as Record<string, unknown>)) {
        if (typeof value === 'string') texts.push(value);
        else walk(value);
      }
    };
    walk(condition);
    const text = texts.join('|');
    for (const hash of rowsByHash.keys()) {
      if (text.includes(hash)) return hash;
    }
    return null;
  };
  return {
    select() {
      let found: Record<string, unknown> | undefined;
      const builder = {
        from: () => builder,
        innerJoin: () => builder,
        leftJoin: () => builder,
        where: (condition: unknown) => {
          const hash = findHash(condition);
          found = hash ? rowsByHash.get(hash) : undefined;
          return builder;
        },
        limit: () => Promise.resolve(found ? [found] : []),
      };
      return builder;
    },
  };
}

/**
 * Membuat aplikasi Nest berisi seluruh controller modul, middleware sesi, dan guard seperti produksi.
 * @param sessionByTokenHash - Peta hash token SHA-256 ke baris sesi+user yang dikembalikan mock DB.
 */
async function createApp(
  sessionByTokenHash: Map<string, Record<string, unknown>>,
  services: Partial<
    Record<
      | 'auth'
      | 'tryouts'
      | 'questions'
      | 'vouchers'
      | 'users'
      | 'cbt'
      | 'transactions'
      | 'classes'
      | 'materials'
      | 'assignments'
      | 'results',
      unknown
    >
  > = {},
) {
  const db = fakeDb(sessionByTokenHash);
  const moduleRef = await Test.createTestingModule({
    controllers: [
      AuthController,
      TryoutsController,
      QuestionsController,
      VouchersController,
      PaymentsController,
      TransactionsController,
      AdminSummaryController,
      UsersController,
      CbtController,
      GradingController,
      ClassesController,
      MaterialsController,
      ClassAssignmentsController,
      AssignmentsController,
      TeacherClassesController,
      ClassResultsController,
    ],
    providers: [
      { provide: DRIZZLE_DB, useValue: db },
      { provide: TryoutsService, useValue: services.tryouts ?? {} },
      { provide: QuestionsService, useValue: services.questions ?? {} },
      { provide: VouchersService, useValue: services.vouchers ?? {} },
      { provide: PaymentsService, useValue: { getModuleInfo: () => ({}) } },
      { provide: TransactionsService, useValue: services.transactions ?? {} },
      {
        provide: UsersService,
        useValue: services.users ?? { getModuleInfo: () => ({}) },
      },
      { provide: CbtService, useValue: services.cbt ?? {} },
      { provide: GradingService, useValue: {} },
      { provide: ClassesService, useValue: services.classes ?? {} },
      { provide: MaterialsService, useValue: services.materials ?? {} },
      { provide: AssignmentsService, useValue: services.assignments ?? {} },
      { provide: ResultsService, useValue: services.results ?? {} },
      // `AuthController` menyuntik ketiga layanan ini di konstruktornya; cukup
      // stub karena hanya `GET /api/auth/me` yang dipanggil di sini dan itu
      // membaca `req.user` tanpa menyentuh database.
      { provide: AuthService, useValue: services.auth ?? {} },
      { provide: GoogleOAuthService, useValue: {} },
      { provide: ProfileService, useValue: {} },
      AuthGuard,
      RolesGuard,
    ],
  }).compile();

  const app: INestApplication = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  const middleware = new SessionAuthMiddleware(db as never);
  app.use((req: never, res: never, next: () => void) =>
    middleware.use(req, res, next),
  );
  await app.listen(0);
  const baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  return { app, baseUrl };
}

const VOUCHER_ID = '11111111-1111-4111-8111-111111111111';
// Token mentah dikirim lewat cookie; middleware mencari hash SHA-256-nya di database.
const ANONYMOUS = { hash: 'h-anonim' };
const STUDENT = { hash: 'h-student', role: 'student' };
const GRADELESS_STUDENT = {
  hash: 'h-student-nograde',
  role: 'student',
  grade: null,
};
const TEACHER = { hash: 'h-teacher', role: 'teacher' };
const ADMIN = { hash: 'h-admin', role: 'admin' };

describe('Batas API — autentikasi dan otorisasi modul', () => {
  let app: INestApplication;
  let baseUrl: string;
  const sessionFor = (who: {
    hash: string;
    role?: string;
    grade?: string | null;
  }) =>
    who.role
      ? new Map([
          [
            hashSessionToken(who.hash),
            {
              sessionId: 's-1',
              id: VOUCHER_ID,
              fullname: 'Pengguna',
              email: 'u@example.test',
              whatsapp: null,
              role: who.role,
              authProvider: 'local',
              isMember: false,
              onboardingCompleted: true,
              level: 'SMA',
              grade: who.grade === undefined ? '12' : who.grade,
              stream: null,
              readiness: null,
              studyTargets: [],
            },
          ],
        ])
      : new Map();

  async function boot(
    who: { hash: string; role?: string; grade?: string | null },
    services: Parameters<typeof createApp>[1] = {},
  ) {
    const created = await createApp(sessionFor(who), services);
    app = created.app;
    baseUrl = created.baseUrl;
  }

  afterEach(async () => {
    await app?.close();
  });

  const headers = (who: { hash: string }) => ({
    cookie: `tt_session=${who.hash}`,
  });

  it('menolak penelepon anonim pada endpoint penghapus konten dan tanpa cookie sesi', async () => {
    await boot(ANONYMOUS);
    const attempts: Array<[string, string]> = [
      ['DELETE', '/api/tryouts/1'],
      ['POST', '/api/tryouts'],
      ['DELETE', '/api/questions/1'],
      ['POST', '/api/questions'],
      ['DELETE', '/api/questions/subtests/1/2'],
      ['DELETE', '/api/vouchers/11111111-1111-4111-8111-111111111111'],
      ['POST', '/api/vouchers'],
      ['POST', '/api/vouchers/redeem'],
      ['GET', '/api/admin/summary'],
    ];
    for (const [method, path] of attempts) {
      const response = await fetch(`${baseUrl}${path}`, { method });
      expect([method, path, response.status]).toEqual([method, path, 401]);
    }
  });

  it('menolak pengajar yang menulis ke paket tryout dan bank soal', async () => {
    await boot(TEACHER);
    const writes: Array<[string, string]> = [
      ['POST', '/api/tryouts'],
      ['PATCH', '/api/tryouts/1'],
      ['PATCH', '/api/tryouts/1/publish'],
      ['DELETE', '/api/tryouts/1'],
      ['POST', '/api/tryouts/1/subtests'],
      ['DELETE', '/api/tryouts/1/subtests/2'],
      ['POST', '/api/questions'],
      ['PATCH', '/api/questions/1'],
      ['DELETE', '/api/questions/1'],
      ['POST', '/api/questions/subtests/1'],
    ];
    for (const [method, path] of writes) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: headers(TEACHER),
      });
      expect([method, path, response.status]).toEqual([method, path, 403]);
    }
  });

  it('menolak peserta pada manajemen voucher, pengguna, dan ringkasan admin', async () => {
    await boot(STUDENT);
    for (const path of [
      '/api/admin/summary',
      '/api/users/status',
      '/api/payments/status',
    ]) {
      const response = await fetch(`${baseUrl}${path}`, {
        headers: headers(STUDENT),
      });
      expect([path, response.status]).toEqual([path, 403]);
    }
  });

  it('peserta tidak boleh mengonfirmasi transaksi atau mengubah status transaksi; admin boleh (#39)', async () => {
    // Peserta bukan admin: endpoint konfirmasi dan PATCH ditolak 403 sebelum
    // menyentuh layanan.
    await boot(STUDENT);
    for (const [method, path] of [
      ['POST', `/api/transactions/${VOUCHER_ID}/confirm`],
      ['PATCH', `/api/transactions/${VOUCHER_ID}`],
      ['GET', `/api/transactions/${VOUCHER_ID}`],
    ] as Array<[string, string]>) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: headers(STUDENT),
      });
      expect([method, path, response.status]).toEqual([method, path, 403]);
    }

    // Admin mengonfirmasi transaksi lewat endpoint confirm.
    const confirm = jest
      .fn()
      .mockResolvedValue({ id: VOUCHER_ID, status: 'Berhasil' });
    const created = await createApp(sessionFor(ADMIN), {
      transactions: { confirm },
    });
    app = created.app;
    baseUrl = created.baseUrl;
    const response = await fetch(
      `${baseUrl}/api/transactions/${VOUCHER_ID}/confirm`,
      { method: 'POST', headers: headers(ADMIN) },
    );
    expect(response.status).toBe(200);
    expect(confirm).toHaveBeenCalledWith(VOUCHER_ID, {
      id: VOUCHER_ID,
      role: 'admin',
    });
  });

  it('peserta hanya membaca transaksinya sendiri; admin membaca semua dengan filter (#39)', async () => {
    const findAll = jest.fn().mockResolvedValue([]);
    const findMine = jest.fn().mockResolvedValue([]);
    await boot(STUDENT, { transactions: { findAll, findMine } });

    const response = await fetch(`${baseUrl}/api/transactions`, {
      headers: headers(STUDENT),
    });
    expect(response.status).toBe(200);
    expect(findMine).toHaveBeenCalledWith(VOUCHER_ID);
    expect(findAll).not.toHaveBeenCalled();

    // Aplikasi peserta ditutup sebelum aplikasi admin dibuat: dua server
    // hidup bersamaan tidak perlu, dan `afterEach` hanya menutup yang aktif.
    await app.close();
    await boot(ADMIN, { transactions: { findAll, findMine } });
    const list = await fetch(`${baseUrl}/api/transactions?status=Menunggu`, {
      headers: headers(ADMIN),
    });
    expect(list.status).toBe(200);
    expect(findAll).toHaveBeenCalledWith({ status: 'Menunggu' });
  });

  it('peserta boleh membuat transaksi untuk dirinya sendiri tanpa body studentId (#39)', async () => {
    const create = jest
      .fn()
      .mockResolvedValue({ id: VOUCHER_ID, status: 'Menunggu' });
    const created = await createApp(sessionFor(STUDENT), {
      transactions: { create },
    });
    app = created.app;
    baseUrl = created.baseUrl;

    const response = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
      body: JSON.stringify({ tryoutId: 1, paymentMethod: 'GoPay / QRIS' }),
    });

    expect(response.status).toBe(201);
    expect(create).toHaveBeenCalledWith(
      { tryoutId: 1, paymentMethod: 'GoPay / QRIS' },
      { id: VOUCHER_ID, role: 'student' },
    );
  });

  it('penukaran voucher: peserta dan admin boleh, pengajar dan penelepon anonim ditolak (#40)', async () => {
    // Anonim ditolak 401 sebelum menyentuh layanan.
    await boot(ANONYMOUS);
    const anonim = await fetch(`${baseUrl}/api/vouchers/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'PROMO2026' }),
    });
    expect(anonim.status).toBe(401);

    // Pengajar bukan peserta: manajemen voucher tetap admin saja.
    await app.close();
    await boot(TEACHER);
    const pengajar = await fetch(`${baseUrl}/api/vouchers/redeem`, {
      method: 'POST',
      headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'PROMO2026' }),
    });
    expect(pengajar.status).toBe(403);

    // Peserta menukar kode voucher; kode dinormalkan (trim + huruf kapital)
    // oleh DTO sebelum sampai ke layanan.
    const redeem = jest.fn().mockResolvedValue({ message: 'ok', data: {} });
    await app.close();
    await boot(STUDENT, { vouchers: { redeem } });
    const peserta = await fetch(`${baseUrl}/api/vouchers/redeem`, {
      method: 'POST',
      headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '  promo2026 ' }),
    });
    expect(peserta.status).toBe(200);
    expect(redeem).toHaveBeenCalledWith('PROMO2026');

    // Kode kosong ditolak 400 oleh validasi DTO.
    const kosong = await fetch(`${baseUrl}/api/vouchers/redeem`, {
      method: 'POST',
      headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '' }),
    });
    expect(kosong.status).toBe(400);

    // Admin juga boleh menukar (mis. demo di layar admin). Manajemen voucher
    // peserta tetap 403: rute redeem menimpa `@Roles('admin')` kelas, bukan
    // membuka seluruh `/api/vouchers`.
    await app.close();
    await boot(ADMIN, { vouchers: { redeem } });
    const admin = await fetch(`${baseUrl}/api/vouchers/redeem`, {
      method: 'POST',
      headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'PROMO2026' }),
    });
    expect(admin.status).toBe(200);
  });

  it('admin tetap boleh menulis paket, soal, dan voucher', async () => {
    const tryoutsRemove = jest
      .fn()
      .mockResolvedValue({ message: 'ok', data: { id: 1 } });
    const questionsRemove = jest
      .fn()
      .mockResolvedValue({ message: 'ok', data: { id: 1 } });
    const vouchersRemove = jest
      .fn()
      .mockResolvedValue({ message: 'ok', data: { id: VOUCHER_ID } });
    const created = await createApp(sessionFor(ADMIN), {
      tryouts: { remove: tryoutsRemove },
      questions: { remove: questionsRemove },
      vouchers: { remove: vouchersRemove },
    });
    app = created.app;
    baseUrl = created.baseUrl;
    const deletes: Array<[string, jest.Mock, number | string]> = [
      ['/api/tryouts/1', tryoutsRemove, 1],
      ['/api/questions/1', questionsRemove, 1],
      [`/api/vouchers/${VOUCHER_ID}`, vouchersRemove, VOUCHER_ID],
    ];
    for (const [path] of deletes) {
      const response = await fetch(`${baseUrl}${path}`, {
        method: 'DELETE',
        headers: headers(ADMIN),
      });
      expect([path, response.status]).toEqual([path, 200]);
    }
    expect(tryoutsRemove).toHaveBeenCalledWith(1);
    expect(questionsRemove).toHaveBeenCalledWith(1);
    expect(vouchersRemove).toHaveBeenCalledWith(VOUCHER_ID);
  });

  it('admin boleh memperbarui sebagian soal dengan DTO turunan PartialType', async () => {
    const update = jest.fn().mockResolvedValue({ id: 1, type: 'essay' });
    const created = await createApp(sessionFor(ADMIN), {
      questions: { update },
    });
    app = created.app;
    baseUrl = created.baseUrl;
    const response = await fetch(`${baseUrl}/api/questions/1`, {
      method: 'PATCH',
      headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'essay' }),
    });
    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith(1, { type: 'essay' });
    const invalid = await fetch(`${baseUrl}/api/questions/1`, {
      method: 'PATCH',
      headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'bukan_tipe' }),
    });
    expect(invalid.status).toBe(400);
  });

  it('status modul cbt juga menolak penelepon anonim', async () => {
    await boot(ANONYMOUS, {
      cbt: { getModuleInfo: jest.fn().mockResolvedValue({ module: 'cbt' }) },
    });
    const response = await fetch(`${baseUrl}/api/cbt/status`);
    expect(response.status).toBe(401);
  });

  it('peserta yang masuk boleh membaca paket dan soal, tetapi tidak boleh menghapus', async () => {
    await boot(STUDENT, {
      tryouts: { findAll: jest.fn().mockResolvedValue([]) },
    });
    const read = await fetch(`${baseUrl}/api/tryouts`, {
      headers: headers(STUDENT),
    });
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual([]);
    const write = await fetch(`${baseUrl}/api/tryouts/1`, {
      method: 'DELETE',
      headers: headers(STUDENT),
    });
    expect(write.status).toBe(403);
  });

  it('kelas: baca boleh sesi mana pun, tulis hanya admin (#42)', async () => {
    const CLASS_ID = '11111111-1111-4111-8111-111111111111';
    const TEACHER_ID = '22222222-2222-4222-8222-222222222222';

    // Penelepon anonim ditolak 401 sebelum menyentuh layanan.
    await boot(ANONYMOUS);
    for (const [method, path] of [
      ['GET', '/api/classes'],
      ['GET', '/api/classes/status'],
      ['GET', `/api/classes/${CLASS_ID}`],
      ['POST', '/api/classes'],
      ['PATCH', `/api/classes/${CLASS_ID}`],
      ['DELETE', `/api/classes/${CLASS_ID}`],
    ] as Array<[string, string]>) {
      const response = await fetch(`${baseUrl}${path}`, { method });
      expect([method, path, response.status]).toEqual([method, path, 401]);
    }

    // Peserta dan pengajar boleh membaca daftar serta detail kelas...
    const findAll = jest.fn().mockResolvedValue([]);
    const findOne = jest.fn().mockResolvedValue({ id: CLASS_ID });
    const getModuleInfo = jest.fn().mockReturnValue({ module: 'classes' });
    for (const who of [STUDENT, TEACHER]) {
      await app.close();
      await boot(who, { classes: { findAll, findOne, getModuleInfo } });
      // `GET /classes/status` tidak tertangkap rute `:id` (uuid) — didaftarkan
      // sebelum `:id` di controller.
      const info = await fetch(`${baseUrl}/api/classes/status`, {
        headers: headers(who),
      });
      expect([who.role, 'GET /classes/status', info.status]).toEqual([
        who.role,
        'GET /classes/status',
        200,
      ]);
      const list = await fetch(`${baseUrl}/api/classes`, {
        headers: headers(who),
      });
      expect([who.role, 'GET /classes', list.status]).toEqual([
        who.role,
        'GET /classes',
        200,
      ]);
      const detail = await fetch(`${baseUrl}/api/classes/${CLASS_ID}`, {
        headers: headers(who),
      });
      expect([who.role, 'GET /classes/:id', detail.status]).toEqual([
        who.role,
        'GET /classes/:id',
        200,
      ]);
    }
    expect(findAll).toHaveBeenCalled();

    // ...tetapi tidak boleh menulis kelas.
    for (const who of [STUDENT, TEACHER]) {
      await app.close();
      await boot(who);
      for (const [method, path] of [
        ['POST', '/api/classes'],
        ['PATCH', `/api/classes/${CLASS_ID}`],
        ['DELETE', `/api/classes/${CLASS_ID}`],
      ] as Array<[string, string]>) {
        const response = await fetch(`${baseUrl}${path}`, {
          method,
          headers: headers(who),
        });
        expect([who.role, method, path, response.status]).toEqual([
          who.role,
          method,
          path,
          403,
        ]);
      }
    }

    // Admin menugaskan pengajar lewat PATCH teacherId, membuat, dan menghapus.
    const update = jest
      .fn()
      .mockResolvedValue({ id: CLASS_ID, teacherId: TEACHER_ID });
    const create = jest.fn().mockResolvedValue({ id: CLASS_ID });
    const remove = jest.fn().mockResolvedValue({
      message: 'Kelas berhasil dihapus',
      data: { id: CLASS_ID },
    });
    await app.close();
    await boot(ADMIN, { classes: { update, create, remove } });

    const assign = await fetch(`${baseUrl}/api/classes/${CLASS_ID}`, {
      method: 'PATCH',
      headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
      body: JSON.stringify({ teacherId: TEACHER_ID }),
    });
    expect(assign.status).toBe(200);
    expect(update).toHaveBeenCalledWith(CLASS_ID, { teacherId: TEACHER_ID });

    const created = await fetch(`${baseUrl}/api/classes`, {
      method: 'POST',
      headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Matematika Persiapan Kelas 12',
        level: 'SMA',
        grade: 12,
        teacherId: TEACHER_ID,
      }),
    });
    expect(created.status).toBe(201);
    // `grade` angka 12 dari klien dinormalkan DTO jadi teks '12' (ADR-0002).
    expect(create).toHaveBeenCalledWith({
      title: 'Matematika Persiapan Kelas 12',
      level: 'SMA',
      grade: '12',
      teacherId: TEACHER_ID,
    });

    const deleted = await fetch(`${baseUrl}/api/classes/${CLASS_ID}`, {
      method: 'DELETE',
      headers: headers(ADMIN),
    });
    expect(deleted.status).toBe(200);
    expect(remove).toHaveBeenCalledWith(CLASS_ID);
  });

  it('kelas: DTO menolak jenjang-kelas yang tidak cocok dan id pengajar yang bukan uuid (#42)', async () => {
    const CLASS_ID = '11111111-1111-4111-8111-111111111111';
    const create = jest.fn().mockResolvedValue({ id: CLASS_ID });
    await boot(ADMIN, { classes: { create } });
    const post = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/classes`, {
        method: 'POST',
        headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    // Kelas SD berkelas 12 ditolak validasi DTO sebelum layanan dipanggil.
    const salahPasangan = await post({
      title: 'Kelas Aneh',
      level: 'SD',
      grade: '12',
    });
    expect(salahPasangan.status).toBe(400);
    expect(create).not.toHaveBeenCalled();

    const salahId = await post({
      title: 'Kelas Pengajar Aneh',
      level: 'SMA',
      grade: '12',
      teacherId: 'bukan-uuid',
    });
    expect(salahId.status).toBe(400);
    expect(create).not.toHaveBeenCalled();

    // Filter daftar yang tidak dikenal juga ditolak DTO.
    await app.close();
    await boot(ADMIN, { classes: { findAll: jest.fn() } });
    const filterSalah = await fetch(`${baseUrl}/api/classes?level=SMAK`, {
      headers: headers(ADMIN),
    });
    expect(filterSalah.status).toBe(400);
  });

  it('kelas: keanggotaan peserta — baca sesi mana pun, daftar/lepas hanya admin (#43)', async () => {
    const CLASS_ID = '11111111-1111-4111-8111-111111111111';
    const STUDENT_ID = '33333333-3333-4333-8333-333333333333';

    // Penelepon anonim ditolak 401 sebelum menyentuh layanan.
    await boot(ANONYMOUS);
    for (const [method, path] of [
      ['GET', `/api/classes/${CLASS_ID}/students`],
      ['POST', `/api/classes/${CLASS_ID}/students`],
      ['DELETE', `/api/classes/${CLASS_ID}/students/${STUDENT_ID}`],
    ] as Array<[string, string]>) {
      const response = await fetch(`${baseUrl}${path}`, { method });
      expect([method, path, response.status]).toEqual([method, path, 401]);
    }

    // Peserta dan pengajar boleh membaca daftar peserta kelas...
    const listStudents = jest.fn().mockResolvedValue([
      {
        studentId: STUDENT_ID,
        fullname: 'Ani',
        email: 'ani@example.test',
        level: 'SMA',
        grade: '12',
        levelMismatch: false,
        enrolledAt: '2027-01-02T01:00:00.000Z',
      },
    ]);
    for (const who of [STUDENT, TEACHER]) {
      await app.close();
      await boot(who, { classes: { listStudents } });
      const response = await fetch(
        `${baseUrl}/api/classes/${CLASS_ID}/students`,
        { headers: headers(who) },
      );
      expect([who.role, 'GET /classes/:id/students', response.status]).toEqual([
        who.role,
        'GET /classes/:id/students',
        200,
      ]);
      const body = (await response.json()) as {
        status: string;
        data: Array<{ studentId: string }>;
      };
      expect(body.status).toBe('success');
      expect(body.data[0].studentId).toBe(STUDENT_ID);
    }
    expect(listStudents).toHaveBeenCalledWith(CLASS_ID);

    // ...tetapi tidak boleh mendaftarkan atau melepas peserta.
    for (const who of [STUDENT, TEACHER]) {
      await app.close();
      await boot(who);
      const enroll = await fetch(
        `${baseUrl}/api/classes/${CLASS_ID}/students`,
        {
          method: 'POST',
          headers: { ...headers(who), 'Content-Type': 'application/json' },
          body: JSON.stringify({ studentIds: [STUDENT_ID] }),
        },
      );
      expect([who.role, 'POST /classes/:id/students', enroll.status]).toEqual([
        who.role,
        'POST /classes/:id/students',
        403,
      ]);
      const removeStudent = await fetch(
        `${baseUrl}/api/classes/${CLASS_ID}/students/${STUDENT_ID}`,
        { method: 'DELETE', headers: headers(who) },
      );
      expect([
        who.role,
        'DELETE /classes/:id/students/:studentId',
        removeStudent.status,
      ]).toEqual([who.role, 'DELETE /classes/:id/students/:studentId', 403]);
    }

    // Admin mendaftarkan peserta: array `studentIds` diteruskan ke layanan
    // bersama id admin pencatat (dari sesi, bukan dari body), dan jawabannya
    // dibungkus envelope `{ status: 'success', ... }`.
    const enrollStudents = jest.fn().mockResolvedValue({
      message: 'Peserta berhasil didaftarkan',
      added: [STUDENT_ID],
      skipped: [],
      data: [],
    });
    const removeStudent = jest.fn().mockResolvedValue({
      message: 'Peserta berhasil dilepas dari kelas',
      data: { classId: CLASS_ID, studentId: STUDENT_ID },
    });
    await app.close();
    await boot(ADMIN, { classes: { enrollStudents, removeStudent } });

    const enrolled = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/students`,
      {
        method: 'POST',
        headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentIds: [STUDENT_ID] }),
      },
    );
    expect(enrolled.status).toBe(201);
    expect(enrollStudents).toHaveBeenCalledWith(
      CLASS_ID,
      [STUDENT_ID],
      VOUCHER_ID,
    );
    const body = (await enrolled.json()) as {
      status: string;
      added: string[];
      skipped: string[];
    };
    expect(body).toMatchObject({
      status: 'success',
      added: [STUDENT_ID],
      skipped: [],
    });

    const removed = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/students/${STUDENT_ID}`,
      { method: 'DELETE', headers: headers(ADMIN) },
    );
    expect(removed.status).toBe(200);
    expect(removeStudent).toHaveBeenCalledWith(CLASS_ID, STUDENT_ID);

    // Body yang bentuknya salah ditolak DTO sebelum layanan dipanggil.
    for (const body of [
      {},
      { studentIds: [] },
      { studentIds: ['bukan-uuid'] },
      { studentIds: STUDENT_ID },
    ]) {
      const invalid = await fetch(
        `${baseUrl}/api/classes/${CLASS_ID}/students`,
        {
          method: 'POST',
          headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      expect(invalid.status).toBe(400);
    }
    expect(enrollStudents).toHaveBeenCalledTimes(1);
  });

  it('materi kelas: baca sesi mana pun, tulis pengajar pemilik kelas atau admin (#44)', async () => {
    const CLASS_ID = '11111111-1111-4111-8111-111111111111';
    const MATERIAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const materi = {
      id: MATERIAL_ID,
      classId: CLASS_ID,
      title: 'Ringkasan Limit Fungsi',
      type: 'text',
      content: 'Limit adalah nilai yang didekati fungsi.',
      url: null,
      position: 0,
      createdBy: VOUCHER_ID,
      createdAt: '2027-01-02T01:00:00.000Z',
      updatedAt: '2027-01-02T01:00:00.000Z',
    };

    // Penelepon anonim ditolak 401 sebelum menyentuh layanan.
    await boot(ANONYMOUS);
    for (const [method, path] of [
      ['GET', `/api/classes/${CLASS_ID}/materials`],
      ['POST', `/api/classes/${CLASS_ID}/materials`],
      ['PATCH', `/api/classes/${CLASS_ID}/materials/${MATERIAL_ID}`],
      ['DELETE', `/api/classes/${CLASS_ID}/materials/${MATERIAL_ID}`],
    ] as Array<[string, string]>) {
      const response = await fetch(`${baseUrl}${path}`, { method });
      expect([method, path, response.status]).toEqual([method, path, 401]);
    }

    // Peserta dan pengajar boleh membaca materi kelas (sesi mana pun)...
    const findAll = jest.fn().mockResolvedValue([materi]);
    for (const who of [STUDENT, TEACHER]) {
      await app.close();
      await boot(who, { materials: { findAll } });
      const response = await fetch(
        `${baseUrl}/api/classes/${CLASS_ID}/materials`,
        { headers: headers(who) },
      );
      expect([who.role, 'GET /classes/:id/materials', response.status]).toEqual(
        [who.role, 'GET /classes/:id/materials', 200],
      );
      const body = (await response.json()) as {
        status: string;
        data: Array<{ id: string; type: string; url: string | null }>;
      };
      expect(body.status).toBe('success');
      expect(body.data[0]).toMatchObject({ id: MATERIAL_ID, type: 'text' });
    }
    expect(findAll).toHaveBeenCalledWith(CLASS_ID);

    // ...tetapi peserta tidak boleh mempublikasikan, mengubah, atau menghapus.
    await app.close();
    await boot(STUDENT);
    for (const [method, path] of [
      ['POST', `/api/classes/${CLASS_ID}/materials`],
      ['PATCH', `/api/classes/${CLASS_ID}/materials/${MATERIAL_ID}`],
      ['DELETE', `/api/classes/${CLASS_ID}/materials/${MATERIAL_ID}`],
    ] as Array<[string, string]>) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
        body: method === 'DELETE' ? undefined : JSON.stringify({ title: 'ab' }),
      });
      expect([method, path, response.status]).toEqual([method, path, 403]);
    }

    // Pengajar membuat materi untuk kelasnya: body diteruskan ke layanan
    // bersama identitas sesi (dari `@CurrentUser()`, bukan dari body).
    const create = jest.fn().mockResolvedValue(materi);
    const update = jest.fn().mockResolvedValue({ ...materi, position: 2 });
    const remove = jest.fn().mockResolvedValue({
      message: 'Materi berhasil dihapus',
      data: materi,
    });
    await app.close();
    await boot(TEACHER, { materials: { create, update, remove } });

    const created = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/materials`,
      {
        method: 'POST',
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '  Ringkasan Limit Fungsi  ',
          type: 'text',
          content: 'Limit adalah nilai yang didekati fungsi.',
        }),
      },
    );
    expect(created.status).toBe(201);
    expect(create).toHaveBeenCalledWith(
      CLASS_ID,
      {
        title: 'Ringkasan Limit Fungsi',
        type: 'text',
        content: 'Limit adalah nilai yang didekati fungsi.',
      },
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
    );
    const createdBody = (await created.json()) as {
      status: string;
      data: { id: string };
    };
    expect(createdBody).toMatchObject({ status: 'success' });
    expect(createdBody.data.id).toBe(MATERIAL_ID);

    const patched = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/materials/${MATERIAL_ID}`,
      {
        method: 'PATCH',
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body: JSON.stringify({ position: 2 }),
      },
    );
    expect(patched.status).toBe(200);
    expect(update).toHaveBeenCalledWith(
      CLASS_ID,
      MATERIAL_ID,
      { position: 2 },
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
    );

    const deleted = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/materials/${MATERIAL_ID}`,
      { method: 'DELETE', headers: headers(TEACHER) },
    );
    expect(deleted.status).toBe(200);
    expect(remove).toHaveBeenCalledWith(
      CLASS_ID,
      MATERIAL_ID,
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
    );
    const deletedBody = (await deleted.json()) as {
      message: string;
      data: { id: string };
    };
    expect(deletedBody).toMatchObject({
      message: 'Materi berhasil dihapus',
      data: { id: MATERIAL_ID },
    });

    // Body yang bentuknya salah ditolak DTO sebelum layanan dipanggil.
    for (const body of [
      {},
      { title: 'ab', type: 'text', content: 'Isi.' },
      { title: 'Jenis Aneh', type: 'pdf', content: 'Isi.' },
      { title: 'Urutan Aneh', type: 'text', content: 'Isi.', position: -1 },
    ]) {
      const invalid = await fetch(
        `${baseUrl}/api/classes/${CLASS_ID}/materials`,
        {
          method: 'POST',
          headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      expect(invalid.status).toBe(400);
    }
    expect(create).toHaveBeenCalledTimes(1);

    // Admin juga boleh menulis materi kelas mana pun.
    const adminCreate = jest.fn().mockResolvedValue(materi);
    await app.close();
    await boot(ADMIN, { materials: { create: adminCreate } });
    const adminPost = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/materials`,
      {
        method: 'POST',
        headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Video Limit',
          type: 'video',
          url: 'https://www.youtube.com/watch?v=abc',
        }),
      },
    );
    expect(adminPost.status).toBe(201);
    expect(adminCreate).toHaveBeenCalledWith(
      CLASS_ID,
      {
        title: 'Video Limit',
        type: 'video',
        url: 'https://www.youtube.com/watch?v=abc',
      },
      expect.objectContaining({ id: VOUCHER_ID, role: 'admin' }),
    );
  });

  it('materi kelas: pengajar kelas lain dan pasangan jenis ↔ isi ditolak di layanan (#44)', async () => {
    const CLASS_ID = '11111111-1111-4111-8111-111111111111';
    const MATERIAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    // Pengajar bukan pemilik kelas: layanan menolak 403 lewat jalur HTTP.
    const create = jest
      .fn()
      .mockRejectedValue(
        new ForbiddenException(
          'Anda bukan pengajar kelas ini; materi kelas lain tidak dapat diubah.',
        ),
      );
    await boot(TEACHER, { materials: { create } });
    const bukanPemilik = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/materials`,
      {
        method: 'POST',
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Materi Kelas Lain',
          type: 'text',
          content: 'Isi.',
        }),
      },
    );
    expect(bukanPemilik.status).toBe(403);

    // Aturan jenis ↔ isi tinggal di layanan: jenis `video` tanpa url dan url
    // `javascript:` ditolak 400 dengan pesan Indonesia.
    const createInvalid = jest
      .fn()
      .mockRejectedValue(
        new BadRequestException(
          'Tautan materi harus berupa alamat http atau https.',
        ),
      );
    await app.close();
    await boot(TEACHER, { materials: { create: createInvalid } });
    for (const body of [
      { title: 'Video Tanpa Tautan', type: 'video' },
      { title: 'Tautan Jahat', type: 'video', url: 'javascript:alert(1)' },
      { title: 'Teks Kosong', type: 'text', content: '   ' },
    ]) {
      const response = await fetch(
        `${baseUrl}/api/classes/${CLASS_ID}/materials`,
        {
          method: 'POST',
          headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      expect(response.status).toBe(400);
    }

    // Kelas atau materi yang tidak ada → 404 dari layanan.
    const update = jest
      .fn()
      .mockRejectedValue(
        new NotFoundException(
          `Materi dengan ID ${MATERIAL_ID} tidak ditemukan.`,
        ),
      );
    await app.close();
    await boot(TEACHER, { materials: { update } });
    const ghost = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/materials/${MATERIAL_ID}`,
      {
        method: 'PATCH',
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Judul Baru' }),
      },
    );
    expect(ghost.status).toBe(404);
  });

  it('tugas kelas: baca sesi mana pun, tulis pengajar pemilik kelas atau admin (#45)', async () => {
    const CLASS_ID = '11111111-1111-4111-8111-111111111111';
    const ASSIGNMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const SUBMISSION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const tugas = {
      id: ASSIGNMENT_ID,
      classId: CLASS_ID,
      title: 'Latihan persamaan linear',
      instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
      dueAt: '2027-01-03T23:59:00.000Z',
      createdBy: VOUCHER_ID,
      createdAt: '2027-01-02T01:00:00.000Z',
      updatedAt: '2027-01-02T01:00:00.000Z',
    };

    // Penelepon anonim ditolak 401 sebelum menyentuh layanan — sub-rute kelas
    // maupun rute tugas.
    await boot(ANONYMOUS);
    for (const [method, path] of [
      ['GET', `/api/classes/${CLASS_ID}/assignments`],
      ['POST', `/api/classes/${CLASS_ID}/assignments`],
      ['PATCH', `/api/classes/${CLASS_ID}/assignments/${ASSIGNMENT_ID}`],
      ['DELETE', `/api/classes/${CLASS_ID}/assignments/${ASSIGNMENT_ID}`],
      ['GET', `/api/assignments/${ASSIGNMENT_ID}`],
      ['GET', `/api/assignments/${ASSIGNMENT_ID}/submissions`],
      ['GET', `/api/assignments/${ASSIGNMENT_ID}/submissions/me`],
      ['POST', `/api/assignments/${ASSIGNMENT_ID}/submissions`],
      ['PATCH', `/api/assignments/${ASSIGNMENT_ID}/submissions/me`],
      [
        'PATCH',
        `/api/assignments/${ASSIGNMENT_ID}/submissions/${SUBMISSION_ID}/grade`,
      ],
    ] as Array<[string, string]>) {
      const response = await fetch(`${baseUrl}${path}`, { method });
      expect([method, path, response.status]).toEqual([method, path, 401]);
    }

    // Peserta dan pengajar boleh membaca daftar tugas kelas dan detail tugas
    // (sesi mana pun — sama dengan aturan baca kelas/materi)...
    const findAll = jest.fn().mockResolvedValue([tugas]);
    const findOne = jest.fn().mockResolvedValue(tugas);
    for (const who of [STUDENT, TEACHER]) {
      await app.close();
      await boot(who, { assignments: { findAll, findOne } });
      const list = await fetch(
        `${baseUrl}/api/classes/${CLASS_ID}/assignments`,
        {
          headers: headers(who),
        },
      );
      expect([who.role, 'GET /classes/:id/assignments', list.status]).toEqual([
        who.role,
        'GET /classes/:id/assignments',
        200,
      ]);
      const body = (await list.json()) as {
        status: string;
        data: Array<{ id: string; dueAt: string | null }>;
      };
      expect(body.status).toBe('success');
      expect(body.data[0]).toMatchObject({ id: ASSIGNMENT_ID });
      const detail = await fetch(
        `${baseUrl}/api/assignments/${ASSIGNMENT_ID}`,
        {
          headers: headers(who),
        },
      );
      expect([who.role, 'GET /assignments/:id', detail.status]).toEqual([
        who.role,
        'GET /assignments/:id',
        200,
      ]);
    }
    expect(findAll).toHaveBeenCalledWith(CLASS_ID);
    expect(findOne).toHaveBeenCalledWith(ASSIGNMENT_ID);

    // ...tetapi peserta tidak boleh membuat, mengubah, atau menghapus tugas.
    await app.close();
    await boot(STUDENT);
    for (const [method, path] of [
      ['POST', `/api/classes/${CLASS_ID}/assignments`],
      ['PATCH', `/api/classes/${CLASS_ID}/assignments/${ASSIGNMENT_ID}`],
      ['DELETE', `/api/classes/${CLASS_ID}/assignments/${ASSIGNMENT_ID}`],
    ] as Array<[string, string]>) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
        body: method === 'DELETE' ? undefined : JSON.stringify({ title: 'ab' }),
      });
      expect([method, path, response.status]).toEqual([method, path, 403]);
    }

    // Pengajar membuat tugas untuk kelasnya: body diteruskan ke layanan
    // bersama identitas sesi (dari `@CurrentUser()`, bukan dari body).
    const create = jest.fn().mockResolvedValue(tugas);
    const update = jest
      .fn()
      .mockResolvedValue({ ...tugas, title: 'Judul Baru' });
    const remove = jest.fn().mockResolvedValue({
      message: 'Tugas berhasil dihapus',
      data: tugas,
    });
    await app.close();
    await boot(TEACHER, { assignments: { create, update, remove } });

    const created = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/assignments`,
      {
        method: 'POST',
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '  Latihan persamaan linear  ',
          instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
          dueAt: '2027-01-03T23:59:00Z',
        }),
      },
    );
    expect(created.status).toBe(201);
    expect(create).toHaveBeenCalledWith(
      CLASS_ID,
      {
        title: 'Latihan persamaan linear',
        instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
        dueAt: '2027-01-03T23:59:00Z',
      },
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
    );
    const createdBody = (await created.json()) as {
      status: string;
      data: { id: string };
    };
    expect(createdBody).toMatchObject({ status: 'success' });
    expect(createdBody.data.id).toBe(ASSIGNMENT_ID);

    const patched = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/assignments/${ASSIGNMENT_ID}`,
      {
        method: 'PATCH',
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body: JSON.stringify({ dueAt: null }),
      },
    );
    expect(patched.status).toBe(200);
    expect(update).toHaveBeenCalledWith(
      CLASS_ID,
      ASSIGNMENT_ID,
      { dueAt: null },
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
    );

    const deleted = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/assignments/${ASSIGNMENT_ID}`,
      { method: 'DELETE', headers: headers(TEACHER) },
    );
    expect(deleted.status).toBe(200);
    expect(remove).toHaveBeenCalledWith(
      CLASS_ID,
      ASSIGNMENT_ID,
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
    );
    const deletedBody = (await deleted.json()) as {
      message: string;
      data: { id: string };
    };
    expect(deletedBody).toMatchObject({
      message: 'Tugas berhasil dihapus',
      data: { id: ASSIGNMENT_ID },
    });

    // Body yang bentuknya salah ditolak DTO sebelum layanan dipanggil: tenggat
    // tanggal saja (tanpa jam), tenggat bukan ISO, judul pendek, petunjuk kosong.
    for (const body of [
      {},
      { title: 'ab', instructions: 'Isi.', dueAt: '2027-01-03T23:59:00Z' },
      {
        title: 'Latihan',
        instructions: 'Isi.',
        dueAt: '2027-01-03',
      },
      { title: 'Latihan', instructions: 'Isi.', dueAt: 'besok' },
      { title: 'Latihan', instructions: '   ' },
    ]) {
      const invalid = await fetch(
        `${baseUrl}/api/classes/${CLASS_ID}/assignments`,
        {
          method: 'POST',
          headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      expect(invalid.status).toBe(400);
    }
    expect(create).toHaveBeenCalledTimes(1);

    // Admin juga boleh menulis tugas kelas mana pun.
    const adminCreate = jest.fn().mockResolvedValue(tugas);
    await app.close();
    await boot(ADMIN, { assignments: { create: adminCreate } });
    const adminPost = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/assignments`,
      {
        method: 'POST',
        headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Latihan persamaan linear',
          instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
        }),
      },
    );
    expect(adminPost.status).toBe(201);
    expect(adminCreate).toHaveBeenCalledWith(
      CLASS_ID,
      {
        title: 'Latihan persamaan linear',
        instructions: 'Jelaskan langkah menyelesaikan persamaan 2x + 4 = 10.',
      },
      expect.objectContaining({ id: VOUCHER_ID, role: 'admin' }),
    );
  });

  it('tugas kelas: pengajar kelas lain ditolak 403 di layanan (#45)', async () => {
    const CLASS_ID = '11111111-1111-4111-8111-111111111111';
    const ASSIGNMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    // Pengajar bukan pemilik kelas: layanan menolak 403 lewat jalur HTTP.
    const create = jest
      .fn()
      .mockRejectedValue(
        new ForbiddenException(
          'Anda bukan pengajar kelas ini; tugas kelas lain tidak dapat diubah.',
        ),
      );
    await boot(TEACHER, { assignments: { create } });
    const bukanPemilik = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/assignments`,
      {
        method: 'POST',
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Tugas Kelas Lain',
          instructions: 'Isi.',
        }),
      },
    );
    expect(bukanPemilik.status).toBe(403);

    // Aturan tenggat tinggal di layanan: tenggat yang sudah lewat ditolak 400
    // dengan pesan Indonesia lewat jalur HTTP.
    const submit = jest
      .fn()
      .mockRejectedValue(new BadRequestException('Tenggat tugas sudah lewat.'));
    await app.close();
    await boot(STUDENT, { assignments: { submit } });
    const lewatTenggat = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions`,
      {
        method: 'POST',
        headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'x = 3' }),
      },
    );
    expect(lewatTenggat.status).toBe(400);

    // Tugas yang tidak ada → 404 dari layanan.
    const findOne = jest
      .fn()
      .mockRejectedValue(
        new NotFoundException(
          `Tugas dengan ID ${ASSIGNMENT_ID} tidak ditemukan.`,
        ),
      );
    await app.close();
    await boot(TEACHER, { assignments: { findOne } });
    const ghost = await fetch(`${baseUrl}/api/assignments/${ASSIGNMENT_ID}`, {
      headers: headers(TEACHER),
    });
    expect(ghost.status).toBe(404);
  });

  it('tugas kelas: id bukan uuid ditolak 400 oleh ParseUUIDPipe sebelum layanan (#45)', async () => {
    const findAll = jest.fn().mockResolvedValue([]);
    const findOne = jest.fn().mockResolvedValue({ id: 'x' });
    await boot(TEACHER, { assignments: { findAll, findOne } });

    // Jalur pengajar; `submissions/me` hanya untuk peserta (peran diperiksa
    // guard sebelum pipa uuid), jadi diuji di blok pengumpulan.
    for (const path of [
      '/api/classes/bukan-uuid/assignments',
      '/api/assignments/bukan-uuid',
      '/api/assignments/bukan-uuid/submissions',
    ]) {
      const response = await fetch(`${baseUrl}${path}`, {
        headers: headers(TEACHER),
      });
      expect([path, response.status]).toEqual([path, 400]);
    }
    expect(findAll).not.toHaveBeenCalled();
    expect(findOne).not.toHaveBeenCalled();
  });

  it('pengumpulan tugas: peserta mengumpulkan, pengajar melihat, peran lintas jalur ditolak 403 (#45)', async () => {
    const ASSIGNMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const SUBMISSION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const pengumpulan = {
      id: SUBMISSION_ID,
      assignmentId: ASSIGNMENT_ID,
      studentId: VOUCHER_ID,
      studentName: 'Ani',
      studentEmail: 'ani@example.test',
      answer: 'x = 3',
      submittedAt: '2027-01-02T02:00:00.000Z',
      updatedAt: '2027-01-02T02:00:00.000Z',
    };

    // Peserta mengumpulkan jawaban teks: body hanya `{ answer }`, peserta dari
    // sesi — jawaban di-trim DTO sebelum sampai ke layanan.
    const submit = jest.fn().mockResolvedValue(pengumpulan);
    const getMySubmission = jest.fn().mockResolvedValue(null);
    const updateMySubmission = jest.fn().mockResolvedValue({
      ...pengumpulan,
      answer: 'x = 3 (revisi)',
    });
    await boot(STUDENT, {
      assignments: { submit, getMySubmission, updateMySubmission },
    });

    const submitted = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions`,
      {
        method: 'POST',
        headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: '  x = 3  ' }),
      },
    );
    expect(submitted.status).toBe(201);
    expect(submit).toHaveBeenCalledWith(
      ASSIGNMENT_ID,
      'x = 3',
      expect.objectContaining({ id: VOUCHER_ID, role: 'student' }),
    );
    const submittedBody = (await submitted.json()) as {
      status: string;
      data: { id: string };
    };
    expect(submittedBody).toMatchObject({ status: 'success' });
    expect(submittedBody.data.id).toBe(SUBMISSION_ID);

    // Belum mengumpulkan → `{ status: 'success', data: null }`, bukan 404.
    const belum = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions/me`,
      { headers: headers(STUDENT) },
    );
    expect(belum.status).toBe(200);
    expect(await belum.json()).toEqual({ status: 'success', data: null });
    expect(getMySubmission).toHaveBeenCalledWith(
      ASSIGNMENT_ID,
      expect.objectContaining({ id: VOUCHER_ID, role: 'student' }),
    );

    // Ganti jawaban lewat PATCH .../submissions/me.
    const revised = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions/me`,
      {
        method: 'PATCH',
        headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: ' x = 3 (revisi) ' }),
      },
    );
    expect(revised.status).toBe(200);
    expect(updateMySubmission).toHaveBeenCalledWith(
      ASSIGNMENT_ID,
      'x = 3 (revisi)',
      expect.objectContaining({ id: VOUCHER_ID, role: 'student' }),
    );

    // Jawaban kosong ditolak DTO sebelum layanan dipanggil.
    const kosong = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions`,
      {
        method: 'POST',
        headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: '   ' }),
      },
    );
    expect(kosong.status).toBe(400);
    expect(submit).toHaveBeenCalledTimes(1);

    // Peserta tidak boleh membaca daftar pengumpulan (jawaban peserta lain).
    const listSebagaiPeserta = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions`,
      { headers: headers(STUDENT) },
    );
    expect(listSebagaiPeserta.status).toBe(403);

    // Pengajar melihat daftar pengumpulan kelasnya; pengajar tidak
    // mengumpulkan dan tidak punya "me".
    const listSubmissions = jest.fn().mockResolvedValue([pengumpulan]);
    await app.close();
    await boot(TEACHER, { assignments: { listSubmissions } });
    const list = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions`,
      { headers: headers(TEACHER) },
    );
    expect(list.status).toBe(200);
    expect(listSubmissions).toHaveBeenCalledWith(
      ASSIGNMENT_ID,
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
      undefined,
    );
    const listBody = (await list.json()) as {
      status: string;
      data: Array<{ studentName: string }>;
    };
    expect(listBody.status).toBe('success');
    expect(listBody.data[0].studentName).toBe('Ani');

    for (const [method, path] of [
      ['POST', `/api/assignments/${ASSIGNMENT_ID}/submissions`],
      ['PATCH', `/api/assignments/${ASSIGNMENT_ID}/submissions/me`],
      ['GET', `/api/assignments/${ASSIGNMENT_ID}/submissions/me`],
    ] as Array<[string, string]>) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body:
          method === 'GET' ? undefined : JSON.stringify({ answer: 'x = 3' }),
      });
      expect([method, path, response.status]).toEqual([method, path, 403]);
    }

    // Admin boleh membaca daftar pengumpulan; admin tidak mengumpulkan.
    const adminList = jest.fn().mockResolvedValue([pengumpulan]);
    await app.close();
    await boot(ADMIN, { assignments: { listSubmissions: adminList } });
    const adminRead = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions`,
      { headers: headers(ADMIN) },
    );
    expect(adminRead.status).toBe(200);
    const adminPost = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions`,
      {
        method: 'POST',
        headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'x = 3' }),
      },
    );
    expect(adminPost.status).toBe(403);
  });

  it('penilaian tugas: pengajar/admin menilai pengumpulan, peserta ditolak 403, body divalidasi DTO (#46)', async () => {
    const ASSIGNMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const SUBMISSION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const dinilai = {
      id: SUBMISSION_ID,
      assignmentId: ASSIGNMENT_ID,
      studentId: VOUCHER_ID,
      studentName: 'Ani',
      studentEmail: 'ani@example.test',
      answer: 'x = 3',
      submittedAt: '2027-01-02T02:00:00.000Z',
      updatedAt: '2027-01-02T03:00:00.000Z',
      score: 87,
      feedback: 'Langkahnya benar.',
      gradedAt: '2027-01-02T03:00:00.000Z',
      gradedBy: VOUCHER_ID,
    };

    // Pengajar pemilik kelas menilai: body `{ score, feedback }` diteruskan ke
    // layanan, penilai dari sesi (`@CurrentUser()`), dan bentuk respons sama
    // dengan daftar pengumpulan (termasuk field penilaian).
    const gradeSubmission = jest.fn().mockResolvedValue(dinilai);
    const listSubmissions = jest.fn().mockResolvedValue([dinilai]);
    await boot(TEACHER, { assignments: { gradeSubmission, listSubmissions } });

    const dinilaiResponse = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions/${SUBMISSION_ID}/grade`,
      {
        method: 'PATCH',
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body: JSON.stringify({ score: 87, feedback: '  Langkahnya benar.  ' }),
      },
    );
    expect(dinilaiResponse.status).toBe(200);
    expect(gradeSubmission).toHaveBeenCalledWith(
      ASSIGNMENT_ID,
      SUBMISSION_ID,
      { score: 87, feedback: 'Langkahnya benar.' },
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
    );
    const dinilaiBody = (await dinilaiResponse.json()) as {
      status: string;
      data: { score: number; feedback: string; gradedBy: string };
    };
    expect(dinilaiBody).toMatchObject({ status: 'success' });
    expect(dinilaiBody.data).toMatchObject({
      score: 87,
      feedback: 'Langkahnya benar.',
      gradedBy: VOUCHER_ID,
    });

    // Antrean penilaian pengajar: `?graded=false` diteruskan ke layanan.
    const antrean = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions?graded=false`,
      { headers: headers(TEACHER) },
    );
    expect(antrean.status).toBe(200);
    expect(listSubmissions).toHaveBeenCalledWith(
      ASSIGNMENT_ID,
      expect.objectContaining({ role: 'teacher' }),
      'false',
    );

    // Body yang tidak sah ditolak DTO 400 sebelum layanan dipanggil: nilai di
    // luar 0–100, pecahan, teks angka, dan `feedback` yang tidak dikirim.
    for (const body of [
      { score: 101, feedback: 'Baik.' },
      { score: -1, feedback: 'Baik.' },
      { score: 87.5, feedback: 'Baik.' },
      { score: '87', feedback: 'Baik.' },
      { score: 87 },
      { feedback: 'Baik.' },
    ]) {
      const buruk = await fetch(
        `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions/${SUBMISSION_ID}/grade`,
        {
          method: 'PATCH',
          headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      expect([JSON.stringify(body), buruk.status]).toEqual([
        JSON.stringify(body),
        400,
      ]);
    }
    expect(gradeSubmission).toHaveBeenCalledTimes(1);

    // Filter `graded` di luar "true"/"false" ditolak DTO 400.
    const filterBuruk = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions?graded=ya`,
      { headers: headers(TEACHER) },
    );
    expect(filterBuruk.status).toBe(400);
    expect(listSubmissions).toHaveBeenCalledTimes(1);

    // `:submissionId` bukan uuid ditolak ParseUUIDPipe sebelum layanan.
    const bukanUuid = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions/bukan-uuid/grade`,
      {
        method: 'PATCH',
        headers: { ...headers(TEACHER), 'Content-Type': 'application/json' },
        body: JSON.stringify({ score: 87, feedback: 'Baik.' }),
      },
    );
    expect(bukanUuid.status).toBe(400);

    // Admin boleh menilai (superuser tulis modul lain).
    const adminGrade = jest.fn().mockResolvedValue(dinilai);
    await app.close();
    await boot(ADMIN, { assignments: { gradeSubmission: adminGrade } });
    const adminResponse = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions/${SUBMISSION_ID}/grade`,
      {
        method: 'PATCH',
        headers: { ...headers(ADMIN), 'Content-Type': 'application/json' },
        body: JSON.stringify({ score: 87, feedback: 'Baik.' }),
      },
    );
    expect(adminResponse.status).toBe(200);
    expect(adminGrade).toHaveBeenCalledWith(
      ASSIGNMENT_ID,
      SUBMISSION_ID,
      { score: 87, feedback: 'Baik.' },
      expect.objectContaining({ id: VOUCHER_ID, role: 'admin' }),
    );

    // Peserta tidak boleh menilai — ditolak guard 403 sebelum layanan.
    const studentGrade = jest.fn();
    await app.close();
    await boot(STUDENT, { assignments: { gradeSubmission: studentGrade } });
    const siswaMenilai = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions/${SUBMISSION_ID}/grade`,
      {
        method: 'PATCH',
        headers: { ...headers(STUDENT), 'Content-Type': 'application/json' },
        body: JSON.stringify({ score: 100, feedback: 'Saya beri diri 100.' }),
      },
    );
    expect(siswaMenilai.status).toBe(403);
    expect(studentGrade).not.toHaveBeenCalled();

    // Peserta tetap melihat nilainya lewat `me` — bentuk yang sama membawa
    // `score`/`feedback` tanpa rute baru.
    const getMySubmission = jest.fn().mockResolvedValue(dinilai);
    await app.close();
    await boot(STUDENT, { assignments: { getMySubmission } });
    const me = await fetch(
      `${baseUrl}/api/assignments/${ASSIGNMENT_ID}/submissions/me`,
      { headers: headers(STUDENT) },
    );
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as {
      data: { score: number; feedback: string };
    };
    expect(meBody.data).toMatchObject({
      score: 87,
      feedback: 'Langkahnya benar.',
    });
  });

  it('hasil & monitoring kelas: baca untuk pengajar pemilik/admin, peserta dan anonim ditolak, id bukan uuid 400 (#47)', async () => {
    const CLASS_ID = '11111111-1111-4111-8111-111111111111';
    const rekap = {
      class: { id: CLASS_ID, title: 'Matematika', teacherId: VOUCHER_ID },
      assignments: [],
      summary: {
        studentCount: 0,
        assignmentCount: 0,
        submittedCount: 0,
        gradedCount: 0,
        averageScore: null,
      },
      students: [],
    };
    const monitoring = { class: rekap.class, assignments: [], students: [] };
    const classes = [
      { id: CLASS_ID, title: 'Matematika', teacherId: VOUCHER_ID },
    ];

    // Penelepon anonim ditolak 401 di guard, sebelum layanan.
    const listTeacherClasses = jest.fn().mockResolvedValue(classes);
    const classResults = jest.fn().mockResolvedValue(rekap);
    const classMonitoring = jest.fn().mockResolvedValue(monitoring);
    await boot(ANONYMOUS, {
      results: { listTeacherClasses, classResults, classMonitoring },
    });
    for (const path of [
      '/api/teacher/classes',
      `/api/classes/${CLASS_ID}/results`,
      `/api/classes/${CLASS_ID}/monitoring`,
    ]) {
      const response = await fetch(`${baseUrl}${path}`);
      expect([path, response.status]).toEqual([path, 401]);
    }
    expect(listTeacherClasses).not.toHaveBeenCalled();
    expect(classResults).not.toHaveBeenCalled();
    expect(classMonitoring).not.toHaveBeenCalled();

    // Pengajar pemilik membaca kelas yang diajar, rekap hasil, dan monitoring.
    await app.close();
    await boot(TEACHER, {
      results: { listTeacherClasses, classResults, classMonitoring },
    });
    const kelas = await fetch(`${baseUrl}/api/teacher/classes`, {
      headers: headers(TEACHER),
    });
    expect(kelas.status).toBe(200);
    expect(await kelas.json()).toEqual({ status: 'success', data: classes });
    expect(listTeacherClasses).toHaveBeenCalledWith(
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
    );

    const hasil = await fetch(`${baseUrl}/api/classes/${CLASS_ID}/results`, {
      headers: headers(TEACHER),
    });
    expect(hasil.status).toBe(200);
    expect(await hasil.json()).toEqual({ status: 'success', data: rekap });
    expect(classResults).toHaveBeenCalledWith(
      CLASS_ID,
      expect.objectContaining({ id: VOUCHER_ID, role: 'teacher' }),
    );

    const pantau = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/monitoring`,
      {
        headers: headers(TEACHER),
      },
    );
    expect(pantau.status).toBe(200);
    expect(await pantau.json()).toEqual({
      status: 'success',
      data: monitoring,
    });

    // Id kelas bukan uuid ditolak ParseUUIDPipe 400 sebelum layanan.
    classResults.mockClear();
    const bukanUuid = await fetch(`${baseUrl}/api/classes/bukan-uuid/results`, {
      headers: headers(TEACHER),
    });
    expect(bukanUuid.status).toBe(400);
    expect(classResults).not.toHaveBeenCalled();

    // Kelas tidak ada → 404 dari layanan (kelas dibaca lewat `ClassesService`,
    // 404 lebih dulu daripada aturan kepemilikan); pengajar kelas lain → 403
    // (layanan yang memutuskan, bukan guard).
    const notFound = jest
      .fn()
      .mockRejectedValue(
        new NotFoundException(`Kelas dengan ID ${CLASS_ID} tidak ditemukan.`),
      );
    const bukanPemilik = jest
      .fn()
      .mockRejectedValue(
        new ForbiddenException('Anda bukan pengajar kelas ini;'),
      );
    await app.close();
    await boot(TEACHER, {
      results: {
        listTeacherClasses,
        classResults: notFound,
        classMonitoring: notFound,
      },
    });
    for (const path of [
      `/api/classes/${CLASS_ID}/results`,
      `/api/classes/${CLASS_ID}/monitoring`,
    ]) {
      const response = await fetch(`${baseUrl}${path}`, {
        headers: headers(TEACHER),
      });
      expect([path, response.status]).toEqual([path, 404]);
    }
    await app.close();
    await boot(TEACHER, {
      results: {
        listTeacherClasses,
        classResults: bukanPemilik,
        classMonitoring: bukanPemilik,
      },
    });
    const bukanMilik = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/monitoring`,
      {
        headers: headers(TEACHER),
      },
    );
    expect(bukanMilik.status).toBe(403);

    // Admin boleh (superuser baca modul lain).
    await app.close();
    await boot(ADMIN, {
      results: { listTeacherClasses, classResults, classMonitoring },
    });
    const adminHasil = await fetch(
      `${baseUrl}/api/classes/${CLASS_ID}/results`,
      {
        headers: headers(ADMIN),
      },
    );
    expect(adminHasil.status).toBe(200);
    expect(classResults).toHaveBeenLastCalledWith(
      CLASS_ID,
      expect.objectContaining({ id: VOUCHER_ID, role: 'admin' }),
    );

    // Peserta ditolak 403 di guard `@Roles('teacher', 'admin')`.
    const studentCalls = jest.fn();
    await app.close();
    await boot(STUDENT, {
      results: {
        listTeacherClasses: studentCalls,
        classResults: studentCalls,
        classMonitoring: studentCalls,
      },
    });
    for (const path of [
      '/api/teacher/classes',
      `/api/classes/${CLASS_ID}/results`,
      `/api/classes/${CLASS_ID}/monitoring`,
    ]) {
      const response = await fetch(`${baseUrl}${path}`, {
        headers: headers(STUDENT),
      });
      expect([path, response.status]).toEqual([path, 403]);
    }
    expect(studentCalls).not.toHaveBeenCalled();
  });

  it('GET /api/auth/me menolak penelepon anonim dan meneruskan grade sesi ke klien', async () => {
    // `AuthController` kini ikut di-boot; `AuthService` di-stub ke implementasi
    // asli `getCurrentUser` supaya kontrak profil diuji lewat jalur HTTP:
    // `req.user` dari middleware jadi `profile.grade` di respons.
    await boot(ANONYMOUS);
    const anonymous = await fetch(`${baseUrl}/api/auth/me`);
    expect(anonymous.status).toBe(401);

    const getCurrentUser = (user: unknown) =>
      new AuthService({} as never, {} as never).getCurrentUser(user as never);
    await boot(STUDENT, { auth: { getCurrentUser } });
    const response = await fetch(`${baseUrl}/api/auth/me`, {
      headers: headers(STUDENT),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { profile: { level: string; grade: string | null } };
    };
    expect(body.data.profile.level).toBe('SMA');
    expect(body.data.profile.grade).toBe('12');

    // Sesi tanpa kelas: `grade` adalah `null` di respons, bukan string kosong
    // (ADR-0002 "Consequences"). Inilah satu-satunya perubahan kontrak yang
    // benar-benar terlihat klien.
    await boot(GRADELESS_STUDENT, { auth: { getCurrentUser } });
    const gradeless = await fetch(`${baseUrl}/api/auth/me`, {
      headers: headers(GRADELESS_STUDENT),
    });
    expect(gradeless.status).toBe(200);
    const gradelessBody = (await gradeless.json()) as {
      data: { profile: { level: string; grade: string | null } };
    };
    expect(gradelessBody.data.profile.grade).toBeNull();
  });
});
