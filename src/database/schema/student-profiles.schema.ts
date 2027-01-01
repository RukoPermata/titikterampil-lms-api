import {
  jsonb,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { usersTable } from './users.schema';

// Pilihan jenjang pendidikan siswa
export const educationLevelEnum = pgEnum('education_level', [
  'SD',
  'SMP',
  'SMA',
  'Umum',
]);

/** Jenjang pendidikan siswa, sama dengan nilai enum `education_level`. */
export type EducationLevel = (typeof educationLevelEnum.enumValues)[number];

// Tingkat kelas siswa, satu penulisan baku untuk profil siswa maupun kelas.
// Nilainya sama persis dengan GRADES di src/common/grades.ts (ADR-0002).
export const gradeEnum = pgEnum('grade', [
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  '11',
  '12',
  'Gap Year',
  'Umum',
]);

/** Tingkat kelas, sama dengan nilai enum `grade`. */
export type Grade = (typeof gradeEnum.enumValues)[number];

// Tabel profil belajar siswa (1 user punya 1 profil)
export const studentProfilesTable = pgTable('student_profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => usersTable.id, { onDelete: 'cascade' }),
  level: educationLevelEnum('level').notNull(),
  grade: gradeEnum('grade').notNull(),
  stream: varchar('stream', { length: 50 }),
  readiness: varchar('readiness', { length: 50 }),
  studyTargets: jsonb('study_targets').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type StudentProfile = typeof studentProfilesTable.$inferSelect;
export type NewStudentProfile = typeof studentProfilesTable.$inferInsert;
