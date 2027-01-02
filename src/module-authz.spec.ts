import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import {
  AuthGuard,
  hashSessionToken,
  RolesGuard,
  SessionAuthMiddleware,
} from './common/auth';
import { DRIZZLE_DB } from './database/database.constants';
import { createSessionLookupDb } from '../test-support/db-mock';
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

/** Boots every module controller with the production session/guard chain. */
async function createApp(
  sessionByTokenHash: Map<string, Record<string, unknown>>,
  services: Partial<Record<string, unknown>> = {},
) {
  const db = createSessionLookupDb(sessionByTokenHash);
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
      // `GET /api/auth/me` only reads `req.user`; the other auth endpoints are
      // not exercised here.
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
const STUDENT_ID = '33333333-3333-4333-8333-333333333333';
const TEACHER_ID = '22222222-2222-4222-8222-222222222222';
const SUBMISSION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
// The raw token travels in the cookie; the middleware looks up its SHA-256 hash.
const ANONYMOUS = { hash: 'h-anonim' };
const STUDENT = { hash: 'h-student', role: 'student' };
const GRADELESS_STUDENT = {
  hash: 'h-student-nograde',
  role: 'student',
  grade: null,
};
const TEACHER = { hash: 'h-teacher', role: 'teacher' };
const ADMIN = { hash: 'h-admin', role: 'admin' };
type Who = { hash: string; role?: string; grade?: string | null };

describe('Batas API — autentikasi dan otorisasi modul', () => {
  let app: INestApplication;
  let baseUrl: string;

  const sessionFor = (who: Who) =>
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

  async function boot(who: Who, services: Partial<Record<string, unknown>> = {}) {
    const created = await createApp(sessionFor(who), services);
    app = created.app;
    baseUrl = created.baseUrl;
  }

  afterEach(async () => {
    await app?.close();
  });

  const call = (who: Who | null, method: string, path: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(who ? { cookie: `tt_session=${who.hash}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const status = async (
    who: Who | null,
    method: string,
    path: string,
    body?: unknown,
  ) => (await call(who, method, path, body)).status;

  async function expectStatuses(
    who: Who | null,
    method: string,
    paths: string[],
    expected: number,
    body?: unknown,
  ) {
    for (const path of paths) {
      expect([method, path, await status(who, method, path, body)]).toEqual([
        method,
        path,
        expected,
      ]);
    }
  }

  it('menolak penelepon anonim 401 di setiap modul', async () => {
    await boot(ANONYMOUS);
    await expectStatuses(
      null,
      'GET',
      [
        '/api/auth/me',
        '/api/admin/summary',
        '/api/cbt/status',
        '/api/classes',
        `/api/classes/${VOUCHER_ID}/students`,
        `/api/classes/${VOUCHER_ID}/materials`,
        `/api/classes/${VOUCHER_ID}/assignments`,
        `/api/assignments/${VOUCHER_ID}`,
        '/api/teacher/classes',
      ],
      401,
    );
    await expectStatuses(
      null,
      'POST',
      ['/api/tryouts', '/api/questions', '/api/vouchers'],
      401,
    );
  });

  it('menolak pengajar yang menulis ke paket tryout dan bank soal', async () => {
    await boot(TEACHER);
    for (const [method, paths] of [
      [
        'POST',
        [
          '/api/tryouts',
          '/api/tryouts/1/subtests',
          '/api/questions',
          '/api/questions/subtests/1',
        ],
      ],
      [
        'PATCH',
        ['/api/tryouts/1', '/api/tryouts/1/publish', '/api/questions/1'],
      ],
      [
        'DELETE',
        [
          '/api/tryouts/1',
          '/api/tryouts/1/subtests/2',
          '/api/questions/1',
        ],
      ],
    ] as Array<[string, string[]]>) {
      await expectStatuses(TEACHER, method, paths, 403);
    }
  });

  it('menolak peserta pada permukaan admin dan transaksi (#39)', async () => {
    await boot(STUDENT, {
      transactions: {
        findOne: jest.fn().mockResolvedValue({ id: VOUCHER_ID }),
      },
    });
    await expectStatuses(
      STUDENT,
      'GET',
      ['/api/admin/summary', '/api/users/status', '/api/payments/status'],
      403,
    );
    await expectStatuses(
      STUDENT,
      'GET',
      [`/api/transactions/${VOUCHER_ID}`],
      403,
    );
    await expectStatuses(
      STUDENT,
      'PATCH',
      [`/api/transactions/${VOUCHER_ID}`],
      403,
    );

    const confirm = jest
      .fn()
      .mockResolvedValue({ id: VOUCHER_ID, status: 'Berhasil' });
    await app.close();
    await boot(ADMIN, { transactions: { confirm } });
    expect(
      await status(ADMIN, 'POST', `/api/transactions/${VOUCHER_ID}/confirm`),
    ).toBe(200);
  });

  it('penukaran voucher: peserta dan admin boleh, pengajar dan anonim ditolak (#40)', async () => {
    await boot(ANONYMOUS);
    expect(
      await status(null, 'POST', '/api/vouchers/redeem', { code: 'PROMO2026' }),
    ).toBe(401);

    await app.close();
    await boot(TEACHER);
    expect(
      await status(TEACHER, 'POST', '/api/vouchers/redeem', {
        code: 'PROMO2026',
      }),
    ).toBe(403);

    const redeem = jest.fn().mockResolvedValue({ message: 'ok', data: {} });
    await app.close();
    await boot(STUDENT, { vouchers: { redeem } });
    expect(
      await status(STUDENT, 'POST', '/api/vouchers/redeem', {
        code: '  promo2026 ',
      }),
    ).toBe(200);
    expect(
      await status(STUDENT, 'POST', '/api/vouchers/redeem', { code: '' }),
    ).toBe(400);

    await app.close();
    await boot(ADMIN, { vouchers: { redeem } });
    expect(
      await status(ADMIN, 'POST', '/api/vouchers/redeem', { code: 'PROMO2026' }),
    ).toBe(200);
  });

  it('admin boleh menulis paket, soal, dan voucher', async () => {
    const ok = jest.fn().mockResolvedValue({ message: 'ok', data: { id: 1 } });
    await boot(ADMIN, {
      tryouts: { remove: ok },
      questions: { remove: ok },
      vouchers: { remove: ok },
    });
    await expectStatuses(
      ADMIN,
      'DELETE',
      ['/api/tryouts/1', '/api/questions/1', `/api/vouchers/${VOUCHER_ID}`],
      200,
    );
  });

  it('peserta boleh membaca paket tetapi tidak boleh menghapusnya', async () => {
    await boot(STUDENT, {
      tryouts: { findAll: jest.fn().mockResolvedValue([]) },
    });
    const read = await call(STUDENT, 'GET', '/api/tryouts');
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual([]);
    expect(await status(STUDENT, 'DELETE', '/api/tryouts/1')).toBe(403);
  });

  it('kelas: baca sesi mana pun, tulis hanya admin (#42)', async () => {
    await boot(ANONYMOUS);
    await expectStatuses(
      null,
      'GET',
      ['/api/classes', '/api/classes/status', `/api/classes/${VOUCHER_ID}`],
      401,
    );
    await expectStatuses(
      null,
      'POST',
      ['/api/classes'],
      401,
    );

    const findAll = jest.fn().mockResolvedValue([]);
    const findOne = jest.fn().mockResolvedValue({ id: VOUCHER_ID });
    const getModuleInfo = jest.fn().mockReturnValue({ module: 'classes' });
    for (const who of [STUDENT, TEACHER]) {
      await app.close();
      await boot(who, { classes: { findAll, findOne, getModuleInfo } });
      await expectStatuses(
        who,
        'GET',
        ['/api/classes/status', '/api/classes', `/api/classes/${VOUCHER_ID}`],
        200,
      );
      expect(await status(who, 'POST', '/api/classes')).toBe(403);
      expect(await status(who, 'PATCH', `/api/classes/${VOUCHER_ID}`)).toBe(403);
      expect(await status(who, 'DELETE', `/api/classes/${VOUCHER_ID}`)).toBe(
        403,
      );
    }

    const update = jest
      .fn()
      .mockResolvedValue({ id: VOUCHER_ID, teacherId: TEACHER_ID });
    const create = jest.fn().mockResolvedValue({ id: VOUCHER_ID });
    const remove = jest.fn().mockResolvedValue({ message: 'ok', data: {} });
    await app.close();
    await boot(ADMIN, { classes: { update, create, remove } });
    expect(
      await status(ADMIN, 'PATCH', `/api/classes/${VOUCHER_ID}`, {
        teacherId: TEACHER_ID,
      }),
    ).toBe(200);
    expect(
      await status(ADMIN, 'POST', '/api/classes', {
        title: 'Matematika Persiapan Kelas 12',
        level: 'SMA',
        grade: 12,
        teacherId: TEACHER_ID,
      }),
    ).toBe(201);
    expect(await status(ADMIN, 'DELETE', `/api/classes/${VOUCHER_ID}`)).toBe(
      200,
    );
  });

  it('keanggotaan peserta: baca sesi mana pun, daftar/lepas hanya admin (#43)', async () => {
    await boot(ANONYMOUS);
    await expectStatuses(
      null,
      'GET',
      [`/api/classes/${VOUCHER_ID}/students`],
      401,
    );
    await expectStatuses(
      null,
      'POST',
      [`/api/classes/${VOUCHER_ID}/students`],
      401,
    );

    const listStudents = jest.fn().mockResolvedValue([]);
    for (const who of [STUDENT, TEACHER]) {
      await app.close();
      await boot(who, { classes: { listStudents } });
      expect(
        await status(who, 'GET', `/api/classes/${VOUCHER_ID}/students`),
      ).toBe(200);
      expect(await status(who, 'POST', `/api/classes/${VOUCHER_ID}/students`))
        .toBe(403);
    }

    const enrollStudents = jest.fn().mockResolvedValue({
      message: 'ok',
      added: [STUDENT_ID],
      skipped: [],
      data: [],
    });
    const removeStudent = jest
      .fn()
      .mockResolvedValue({ message: 'ok', data: {} });
    await app.close();
    await boot(ADMIN, { classes: { enrollStudents, removeStudent } });
    expect(
      await status(ADMIN, 'POST', `/api/classes/${VOUCHER_ID}/students`, {
        studentIds: [STUDENT_ID],
      }),
    ).toBe(201);
    expect(
      await status(
        ADMIN,
        'DELETE',
        `/api/classes/${VOUCHER_ID}/students/${STUDENT_ID}`,
      ),
    ).toBe(200);
    expect(
      await status(ADMIN, 'POST', `/api/classes/${VOUCHER_ID}/students`, {
        studentIds: ['bukan-uuid'],
      }),
    ).toBe(400);
  });

  it('materi kelas: baca sesi mana pun, tulis pengajar atau admin (#44)', async () => {
    const MATERIAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const materi = {
      id: MATERIAL_ID,
      classId: VOUCHER_ID,
      title: 'Ringkasan Limit Fungsi',
      type: 'text',
      content: 'Limit adalah nilai yang didekati fungsi.',
      url: null,
      position: 0,
      createdBy: VOUCHER_ID,
      createdAt: '2027-01-02T01:00:00.000Z',
      updatedAt: '2027-01-02T01:00:00.000Z',
    };
    const base = `/api/classes/${VOUCHER_ID}/materials`;

    await boot(ANONYMOUS);
    await expectStatuses(null, 'GET', [base], 401);
    await expectStatuses(null, 'POST', [base], 401);

    const findAll = jest.fn().mockResolvedValue([materi]);
    await app.close();
    await boot(STUDENT, { materials: { findAll } });
    expect(await status(STUDENT, 'GET', base)).toBe(200);
    expect(await status(STUDENT, 'POST', base)).toBe(403);
    expect(
      await status(STUDENT, 'PATCH', `${base}/${MATERIAL_ID}`),
    ).toBe(403);
    expect(
      await status(STUDENT, 'DELETE', `${base}/${MATERIAL_ID}`),
    ).toBe(403);

    const create = jest.fn().mockResolvedValue(materi);
    const update = jest.fn().mockResolvedValue({ ...materi, position: 2 });
    const remove = jest.fn().mockResolvedValue({ message: 'ok', data: materi });
    for (const who of [TEACHER, ADMIN]) {
      await app.close();
      await boot(who, { materials: { create, update, remove } });
      expect(
        await status(who, 'POST', base, {
          title: 'Ringkasan Limit Fungsi',
          type: 'text',
          content: 'Isi.',
        }),
      ).toBe(201);
    }
    expect(
      await status(ADMIN, 'PATCH', `${base}/${MATERIAL_ID}`, { position: 2 }),
    ).toBe(200);
    expect(await status(ADMIN, 'DELETE', `${base}/${MATERIAL_ID}`)).toBe(200);
    expect(
      await status(ADMIN, 'POST', base, {
        title: 'ab',
        type: 'text',
        content: 'Isi.',
      }),
    ).toBe(400);
  });

  it('tugas kelas: baca sesi mana pun, tulis pengajar atau admin (#45)', async () => {
    const ASSIGNMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const base = `/api/classes/${VOUCHER_ID}/assignments`;
    const tugas = {
      id: ASSIGNMENT_ID,
      classId: VOUCHER_ID,
      title: 'Latihan persamaan linear',
      instructions: 'Jelaskan langkah.',
      dueAt: '2027-01-03T23:59:00.000Z',
      createdBy: VOUCHER_ID,
    };

    await boot(ANONYMOUS);
    await expectStatuses(null, 'GET', [base], 401);
    await expectStatuses(null, 'POST', [base], 401);

    const findAll = jest.fn().mockResolvedValue([tugas]);
    const findOne = jest.fn().mockResolvedValue(tugas);
    await app.close();
    await boot(STUDENT, { assignments: { findAll, findOne } });
    expect(await status(STUDENT, 'GET', base)).toBe(200);
    expect(await status(STUDENT, 'GET', `/api/assignments/${ASSIGNMENT_ID}`))
      .toBe(200);
    expect(await status(STUDENT, 'POST', base)).toBe(403);
    expect(
      await status(STUDENT, 'PATCH', `${base}/${ASSIGNMENT_ID}`),
    ).toBe(403);
    expect(
      await status(STUDENT, 'DELETE', `${base}/${ASSIGNMENT_ID}`),
    ).toBe(403);

    const create = jest.fn().mockResolvedValue(tugas);
    const update = jest.fn().mockResolvedValue(tugas);
    const remove = jest.fn().mockResolvedValue({ message: 'ok', data: tugas });
    for (const who of [TEACHER, ADMIN]) {
      await app.close();
      await boot(who, { assignments: { create, update, remove } });
      expect(
        await status(who, 'POST', base, {
          title: 'Latihan persamaan linear',
          instructions: 'Jelaskan langkah.',
        }),
      ).toBe(201);
    }
    expect(
      await status(ADMIN, 'PATCH', `${base}/${ASSIGNMENT_ID}`, { dueAt: null }),
    ).toBe(200);
    expect(await status(ADMIN, 'DELETE', `${base}/${ASSIGNMENT_ID}`)).toBe(200);
    expect(
      await status(ADMIN, 'GET', '/api/classes/bukan-uuid/assignments'),
    ).toBe(400);
  });

  it('pengumpulan & penilaian tugas: peran lintas jalur 403, DTO divalidasi (#45, #46)', async () => {
    const ASSIGNMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const pengumpulan = {
      id: SUBMISSION_ID,
      assignmentId: ASSIGNMENT_ID,
      studentId: VOUCHER_ID,
      studentName: 'Ani',
      studentEmail: 'ani@example.test',
      answer: 'x = 3',
      submittedAt: '2027-01-02T02:00:00.000Z',
      updatedAt: '2027-01-02T02:00:00.000Z',
      score: 87,
      feedback: 'Baik.',
      gradedAt: '2027-01-02T03:00:00.000Z',
      gradedBy: VOUCHER_ID,
    };
    const submisi = `/api/assignments/${ASSIGNMENT_ID}/submissions`;
    const nilai = `${submisi}/${SUBMISSION_ID}/grade`;

    const submit = jest.fn().mockResolvedValue(pengumpulan);
    const getMySubmission = jest.fn().mockResolvedValue(null);
    const updateMySubmission = jest.fn().mockResolvedValue(pengumpulan);
    const gradeSubmission = jest.fn().mockResolvedValue(pengumpulan);
    await boot(STUDENT, {
      assignments: {
        submit,
        getMySubmission,
        updateMySubmission,
        gradeSubmission,
      },
    });
    expect(await status(STUDENT, 'POST', submisi, { answer: '  x = 3  ' }))
      .toBe(201);
    expect(await status(STUDENT, 'GET', `${submisi}/me`)).toBe(200);
    expect(await status(STUDENT, 'PATCH', `${submisi}/me`, { answer: 'x = 4' }))
      .toBe(200);
    expect(await status(STUDENT, 'GET', submisi)).toBe(403);
    expect(
      await status(STUDENT, 'PATCH', nilai, { score: 100, feedback: 'Baik.' }),
    ).toBe(403);

    const listSubmissions = jest.fn().mockResolvedValue([pengumpulan]);
    await app.close();
    await boot(TEACHER, {
      assignments: { listSubmissions, gradeSubmission },
    });
    expect(await status(TEACHER, 'GET', `${submisi}?graded=false`)).toBe(200);
    expect(
      await status(TEACHER, 'PATCH', nilai, { score: 87, feedback: 'Baik.' }),
    ).toBe(200);
    expect(await status(TEACHER, 'POST', submisi, { answer: 'x = 3' })).toBe(
      403,
    );
    expect(await status(TEACHER, 'GET', `${submisi}/me`)).toBe(403);
    expect(
      await status(TEACHER, 'PATCH', nilai, { score: 101, feedback: 'Baik.' }),
    ).toBe(400);
  });

  it('hasil & monitoring kelas: pengajar/admin boleh, peserta dan anonim ditolak (#47)', async () => {
    const paths = [
      '/api/teacher/classes',
      `/api/classes/${VOUCHER_ID}/results`,
      `/api/classes/${VOUCHER_ID}/monitoring`,
    ];
    const stub = jest.fn().mockResolvedValue({ class: { id: VOUCHER_ID } });
    const results = {
      listTeacherClasses: stub,
      classResults: stub,
      classMonitoring: stub,
    };

    await boot(ANONYMOUS, { results });
    await expectStatuses(null, 'GET', paths, 401);

    for (const who of [TEACHER, ADMIN]) {
      await app.close();
      await boot(who, { results });
      await expectStatuses(who, 'GET', paths, 200);
    }

    await app.close();
    await boot(STUDENT, { results });
    await expectStatuses(STUDENT, 'GET', paths, 403);
  });

  it('GET /api/auth/me menolak anonim dan meneruskan grade sesi ke klien', async () => {
    await boot(ANONYMOUS);
    expect(await status(null, 'GET', '/api/auth/me')).toBe(401);

    // Real `getCurrentUser` so `req.user` maps to `profile` through HTTP.
    const getCurrentUser = (user: unknown) =>
      new AuthService({} as never, {} as never).getCurrentUser(user as never);
    await boot(STUDENT, { auth: { getCurrentUser } });
    const response = await call(STUDENT, 'GET', '/api/auth/me');
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { profile: { level: string; grade: string | null } };
    };
    expect(body.data.profile.level).toBe('SMA');
    expect(body.data.profile.grade).toBe('12');

    // Session without a grade returns `null`, not an empty string (ADR-0002).
    await app.close();
    await boot(GRADELESS_STUDENT, { auth: { getCurrentUser } });
    const gradeless = await call(GRADELESS_STUDENT, 'GET', '/api/auth/me');
    expect(gradeless.status).toBe(200);
    const gradelessBody = (await gradeless.json()) as {
      data: { profile: { grade: string | null } };
    };
    expect(gradelessBody.data.profile.grade).toBeNull();
  });
});
