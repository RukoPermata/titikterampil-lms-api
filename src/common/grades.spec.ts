import { gradeEnum, studentProfilesTable } from '../database/schema';
import {
  EDUCATION_LEVELS,
  GRADES,
  GRADES_BY_LEVEL,
  isGradeForLevel,
  LEVEL_BY_GRADE,
  matchStudentToClass,
  normalizeGrade,
  toGrade,
} from './grades';

describe('Kosakata jenjang dan kelas (ADR-0002)', () => {
  it('GRADES sama persis dengan nilai enum PostgreSQL grade', () => {
    // Enum Postgres dan konstanta TypeScript ditulis dua kali; tes ini menolak
    // kalau salah satunya berubah sendirian.
    expect([...GRADES]).toEqual([...gradeEnum.enumValues]);
  });

  it('LEVEL_BY_GRADE adalah kebalikan GRADES_BY_LEVEL dan GRADES adalah gabungannya', () => {
    const dariJenjang: string[] = [];
    for (const level of EDUCATION_LEVELS) {
      for (const grade of GRADES_BY_LEVEL[level]) {
        expect(LEVEL_BY_GRADE[grade]).toBe(level);
        dariJenjang.push(grade);
      }
    }

    // Setiap kelas baku muncul tepat sekali di satu jenjang: tidak ada kelas
    // yang belum punya jenjang atau tercantum di dua jenjang sekaligus.
    expect(new Set(dariJenjang).size).toBe(dariJenjang.length);
    expect([...dariJenjang].sort()).toEqual([...GRADES].sort());
  });

  it('kolom student_profiles.grade bertipe enum grade, bukan varchar', () => {
    const column = studentProfilesTable.grade as unknown as {
      columnType: string;
      enumValues: string[];
    };
    expect(column.columnType).toBe('PgEnumColumn');
    expect(column.enumValues).toEqual([...GRADES]);
  });

  it('jenjang dan kelas saling cocok hanya untuk pasangan yang ada di jenjang itu', () => {
    expect(isGradeForLevel('SD', '4')).toBe(true);
    expect(isGradeForLevel('SMA', '12')).toBe(true);
    expect(isGradeForLevel('SMA', 'Gap Year')).toBe(true);
    expect(isGradeForLevel('Umum', 'Umum')).toBe(true);
    expect(isGradeForLevel('SD', '12')).toBe(false);
    expect(isGradeForLevel('SMP', 'Gap Year')).toBe(false);
    expect(isGradeForLevel('SMA', 'Umum')).toBe(false);
  });

  it('menolak nilai kelas dan jenjang yang tidak dikenal', () => {
    expect(isGradeForLevel('SMA', '13')).toBe(false);
    expect(isGradeForLevel('SMA', '')).toBe(false);
    expect(isGradeForLevel('SMA', 'kelas 12')).toBe(false);
    expect(isGradeForLevel('SMA', 'gap year')).toBe(false);
    expect(isGradeForLevel('SMK', '12')).toBe(false);
    expect(isGradeForLevel(undefined, '12')).toBe(false);
  });

  it('isGradeForLevel menerima nilai mentah tidak dikenal tanpa melempar', () => {
    // Dipakai layanan untuk memvalidasi ulang pasangan efektif hasil PATCH
    // (ADR-0002), jadi nilai apa pun dari baris/DB harus dijawab false, bukan
    // melempar TypeError.
    expect(isGradeForLevel('SD', '4')).toBe(true);
    expect(isGradeForLevel('SD', '12')).toBe(false);
    expect(isGradeForLevel('SMA', 'kunci' as never)).toBe(false);
    expect(isGradeForLevel('SMK', '12')).toBe(false);
    expect(isGradeForLevel(undefined, '12')).toBe(false);
    expect(isGradeForLevel('SMA', undefined)).toBe(false);
    expect(isGradeForLevel(null, null)).toBe(false);
  });

  it('menormalkan nilai kelas lama ke penulisan baku, atau null bila tak dikenali', () => {
    expect(normalizeGrade('12')).toBe('12');
    expect(normalizeGrade(12)).toBe('12');
    expect(normalizeGrade(' 12 ')).toBe('12');
    expect(normalizeGrade('Kelas 12')).toBe('12');
    expect(normalizeGrade('kelas  9')).toBe('9');
    expect(normalizeGrade('gap year')).toBe('Gap Year');
    expect(normalizeGrade('  gap-year ')).toBe('Gap Year');
    expect(normalizeGrade('GAP YEAR')).toBe('Gap Year');
    expect(normalizeGrade('umum')).toBe('Umum');

    // Penormaan hanya mencakup angka, awalan "Kelas", dan variasi huruf/tanda
    // hubung Gap Year/Umum. Angka Romawi bukan penulisan yang pernah dipakai
    // form, jadi tidak dikenali alih-alih ditebak.
    expect(normalizeGrade('xii')).toBeNull();
    expect(normalizeGrade('Kelas IV')).toBeNull();
    expect(normalizeGrade('Kelas XII')).toBeNull();
    expect(normalizeGrade('13')).toBeNull();
    expect(normalizeGrade('')).toBeNull();
    expect(normalizeGrade('   ')).toBeNull();
    expect(normalizeGrade('Alumni')).toBeNull();
    expect(normalizeGrade(null)).toBeNull();
    expect(normalizeGrade(undefined)).toBeNull();
  });

  it('toGrade menolak kelas yang sah tetapi bukan untuk jenjang tersebut', () => {
    expect(toGrade('SMA', 'Kelas 12')).toBe('12');
    expect(toGrade('SMA', 'gap-year')).toBe('Gap Year');
    expect(toGrade('SD', '12')).toBeNull();
    expect(toGrade('Umum', '12')).toBeNull();
  });

  it('mencocokkan siswa ke kelas membandingkan nilai yang sama di kedua sisi', () => {
    expect(matchStudentToClass('SMA', '12', 'SMA', '12')).toBe(true);
    expect(matchStudentToClass('SMA', '12', 'SMA', 'Kelas 12')).toBe(true);
    expect(matchStudentToClass('SMA', 'gap year', 'SMA', 'Gap Year')).toBe(
      true,
    );
    expect(matchStudentToClass('SMP', '9', 'SMP', '9')).toBe(true);

    expect(matchStudentToClass('SMA', '12', 'SMA', '11')).toBe(false);
    expect(matchStudentToClass('SMA', '12', 'SMP', '9')).toBe(false);
    expect(matchStudentToClass('SMA', '12', 'SD', '12')).toBe(false);
    expect(matchStudentToClass('SMA', '12', 'SMA', 'Umum')).toBe(false);
    expect(matchStudentToClass('SMA', 'Umum', 'SMA', '12')).toBe(false);
    expect(matchStudentToClass('SMA', '12', 'SMA', '13')).toBe(false);
    expect(matchStudentToClass('SMA', '12', 'SMK', '12')).toBe(false);
    expect(matchStudentToClass('SMA', undefined, 'SMA', '12')).toBe(false);
  });

  it('jenjang baku hanya berisi empat jenjang yang dikenal', () => {
    expect([...EDUCATION_LEVELS]).toEqual(['SD', 'SMP', 'SMA', 'Umum']);
  });
});
