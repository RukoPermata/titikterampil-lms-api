# 0002 — Grade representation

Date: 2027-01-02

## Context

"Grade" — the class a student is in — was stored as free text in
`student_profiles.grade` (`varchar(20) NOT NULL`) and validated only as a
non-empty string. The allowed values lived in one place in the code: the map
`KELAS_PER_JENJANG` in `src/modules/auth/profile.service.ts`. The DTOs
(`RegisterDto`, `UpdateProfileDto`, `OnboardingDto`) accepted any string up to
20 characters, and `validasiJenjangKelas` compared the raw string against the
map, so `"12"`, `" 12"`, `"Kelas 12"` and `"gap year"` were four different
values in the database and none of them could be compared against a class.

That breaks the ticket's "matching a student to a class compares like with
like": if a student's grade is free text and a class's grade is free text (the
`tryouts.grade` column is `varchar(30)` with no vocabulary either), comparing
the two compares the spelling the user typed, not the grade.

The education level is already a constrained value — the PostgreSQL enum
`education_level` (`SD`, `SMP`, `SMA`, `Umum`) — and the grades that the app
actually offers are closed and small: `GRADES_BY_LEVEL` (then `KELAS_PER_JENJANG`) lists `4`–`6` for SD,
`7`–`9` for SMP, `10`–`12` plus `Gap Year` for SMA, and `Umum` for Umum.

## Decision

The grade is a constrained, enum-like value, not free text. Two levels of
constraint, because the two questions are different:

1. **PostgreSQL enum `grade`** — the database column type for the grade
   vocabulary itself: `'4' '5' '6' '7' '8' '9' '10' '11' '12' 'Gap Year' 'Umum'`.
   `student_profiles.grade` and the future class grade (#42) both use this type,
   so the database refuses a value outside the vocabulary, the same way
   `students.level` refuses a level outside `education_level`.
2. **The pairing with the level** — `grade` alone does not say whether `9` is
   SMP or `12` is SMA. `src/common/grades.ts` holds the one mapping from level
   to grades (`GRADES_BY_LEVEL`: SD→4–6, SMP→7–9, SMA→10–12/Gap Year, Umum→Umum)
   and the one mapping from grade to level (`LEVEL_BY_GRADE`).

`src/common/grades.ts` is the single source of the vocabulary for the
application: the `GRADES` constant (the vocabulary in its one canonical
spelling) with the `Grade` type derived from it, `EDUCATION_LEVELS` with the
`EducationLevel` type, the pairings `GRADES_BY_LEVEL` and `LEVEL_BY_GRADE`,
the predicates `isGrade` / `isEducationLevel` / `isGradeForLevel` /
`isGradeValidForLevel`, the DTO helpers `IsGradeForLevel` (rejects a grade that
does not belong to the level on the same DTO; DTOs with an optional `level`
must re-validate the effective pair in the service — see Consequences) and
`ToGradeText` (turns a numeric `grade` from a client into text before
validation), and `normalizeGrade`/`toGrade` for values that still arrive in a
legacy spelling. `LEVEL_BY_GRADE` has no consumer in this ticket: it is the
inverse lookup the classes module (#42) will use. There is no separate `GRADE`
constant: `GRADES` is the list, `Grade` is the type.

`student_profiles.grade` becomes the `grade` enum. The `education_level` enum is
unchanged and remains the level; `EDUCATION_LEVELS` in `src/common/grades.ts`
mirrors it, and `src/common/grades.spec.ts` pins the TypeScript constants to the
Drizzle enum so the two definitions cannot drift.

An enum was chosen over "constrained string with a validator" because the
database is where the values must converge: a `CHECK`-free `varchar` leaves the
old spellings writable by any client, and the ticket's migration is exactly
getting existing values into one shape. The enum also makes the column
self-describing in the baseline migration.

Matching a student to a class is `matchStudentToClass(studentLevel,
studentGrade, classLevel, classGrade)` in `src/common/grades.ts`: both sides go
through `toGrade`, and the result is true only when both sides are valid for
their own level and the normalized grades are equal. `"12"` on a student profile
and `"Kelas 12"` on a class both become `'12'`; `SMA 12` never matches `SMP 9`.

## Consequences

- `drizzle/20270101180338_baseline/migration.sql` is regenerated from the
  schema with an empty `drizzle/` folder, per ADR-0001: it now creates the
  `grade` enum and declares `"grade" "grade" NOT NULL` on `student_profiles`.
  There is no data migration; the baseline is the only migration.
- `src/database/migrations.spec.ts` pins the `grade` enum's exact values and
  that `student_profiles.grade` is typed `grade`, not `varchar`.
- DTOs (`RegisterDto`, `UpdateProfileDto`, `OnboardingDto`, `CreateTryoutDto`,
  `UpdateTryoutDto`) reject unknown grades with 400 (`IsIn(GRADES)`) and grades
  that do not belong to the level (`IsGradeForLevel` → "Pilihan kelas tidak
  sesuai dengan jenjang."). Each `grade` field is prefixed with
  `@ToGradeText()`, so a client that sends the number `12` is accepted as
  `'12'`; `null` becomes `''` and is rejected, while `undefined` (a field not
  sent at all) stays `undefined` and is skipped by `@IsOptional` on the optional
  DTOs — so `OnboardingDto` and `UpdateTryoutDto` still accept a body without
  `grade`. `SD` grades `1`–`3` are outside the vocabulary (see the callout
  below).
- `UpdateTryoutDto` has optional `level` and optional `grade`, so
  `@IsGradeForLevel` cannot judge the pair when `level` is absent: the DTO
  decorator lets the value through when `level` is missing. DTOs with an
  optional `level` must therefore re-validate the **effective** pair in the
  service. `tryouts.service.ts` `update()` now loads the row and checks
  `isGradeValidForLevel(dto.level ?? existing.level, dto.grade ?? existing.grade)`
  whenever the PATCH sends `level` or `grade`, throwing 400 with the same
  pairing message — otherwise `PATCH /api/tryouts/1 { "grade": "12" }` on an SD
  tryout would be accepted. `profile.service.ts` covers the same hole for
  `OnboardingDto` (`validasiJenjangKelas(dto.level ?? authUser.level ?? 'SMA',
  dto.grade ?? authUser.grade ?? '12')`). `src/modules/tryouts/tryouts.service.spec.ts`
  pins both directions of that PATCH check. Because the check validates the
  effective pair, a legacy `tryouts.grade` row (see the next bullet) that holds
  a value outside the vocabulary must be given a valid `level` **and** `grade`
  in the same PATCH to be fixable; a PATCH that sends only `grade` on such a
  row resolves the pair against the legacy value and gets a 400.
- The error messages live once in `src/common/grades.ts` — `GRADE_MESSAGE`,
  `LEVEL_MESSAGE`, `GRADE_LEVEL_MESSAGE` — and every auth and tryout DTO
  imports them, so a client sees the same text whichever DTO rejects the input;
  the specs still assert those exact strings.
- `validasiJenjangKelas` in `profile.service.ts` calls `toGrade` and returns
  the canonical `Grade`. The normalization there exists for legacy session
  snapshots (`authUser.grade`, read from a session created before the enum),
  not for DTO input: DTO values have already passed `@IsIn(GRADES)`, so for
  them `toGrade` only checks the level–grade pairing. The alias
  `KELAS_PER_JENJANG` that used to re-export the map is deleted; the one
  definition lives in `src/common/grades.ts` as `GRADES_BY_LEVEL`.
- `tryouts.grade` stays `varchar(30)` in this ticket: the `tryouts` table is the
  current owner of "class" until the classes table (#42) exists, and changing
  its column type is #42's decision. Its DTOs already speak `GRADES`, so the
  comparison the classes module will do is like-with-like from day one. Rows
  written before this ticket are **not** backfilled, so a legacy `tryouts.grade`
  row can hold a value outside the vocabulary (the old DTOs accepted any string
  up to 20 characters while the column is `varchar(30)`).
  `matchStudentToClass` returns `false` for such a value
  — it will not match any student — rather than mis-matching it; #42 decides
  how those rows are migrated.
- Existing values: `normalizeGrade` covers exactly bare numerals (as text or
  `number`), a "Kelas" prefix with the numeral (`"Kelas 12"`, `"kelas  9"`),
  and case/separator variants of `Gap Year` and `Umum` (`"gap-year"`,
  `"GAP YEAR"`, `"umum"`). Roman numerals (`"xii"`, `"Kelas IV"`) are **not**
  recognized — the old forms and profile selectors only ever produced bare
  numerals and `Gap Year` / `Umum` — and return `null`, so they are rejected
  (400), not guessed. `toGrade(level, value)` returns `null` when the
  normalized grade is not valid for the level. A value that normalizes to
  `null` is rejected (400), not silently stored.
- `GET /api/auth/me` returns `grade: null` when the profile has no grade yet
  (`auth.service.ts`), not `''`. This is a deliberate contract change: `null`
  says "no grade" honestly instead of pretending the grade is the empty
  string. lms-web's `mapAuthSessionUser` (`src/features/auth/api.js`) reads
  `profile?.grade || '12'`, so the null falls back to the same `'12'` default
  the old empty string did. That fallback in lms-web is part of this contract
  change and must stay (or be replaced by an explicit "no grade" state) in the
  frontend follow-up. `src/module-authz.spec.ts` boots `AuthController` and
  asserts `GET /api/auth/me` returns the session's `grade` through HTTP.
- `saveOnboarding` still defaults to `SMA` / `'12'` when neither the DTO nor the
  session has a level or grade (`dto.grade ?? authUser.grade ?? '12'`). That is
  pre-existing behaviour, documented here: onboarding may fill in SMA/12 for a
  profile that never had one, while `/me` reports `null` honestly for a profile
  that has none.

## Who must change (breaking change)

The stricter DTOs turn non-canonical grades into a 400, and this is intentional.
The lms-web changes below are a **required follow-up in the other repo** (the
forms, the admin tryout page, and the `/me` consumer), tracked with #34 and not
optional: the API is the one that changed, and each of these callers either
sends a value the API now refuses or reads a field whose contract changed. The
callers that still emit or compare non-canonical grades:

- **lms-web forms** — `RegisterForm.jsx` (the grade select starts at the string
  `'10'`), `OnboardingForm.jsx` (`grade: String(grade)`), `StudentProfile.jsx`
  (`gradeRanges` also lists numbers for SD/SMP/SMA and sends `String(grade)`), and
  `features/auth/actions.js` (its own `gradeRanges` lists `SD: [4, 5, 6]` as
  **numbers** and compares with `String(g) === String(candidate.grade)`, so it
  accepts both a number and its string form). A `grade` sent as a JSON number
  now passes only because the DTOs normalize it with `@ToGradeText()`; a
  non-canonical spelling (`'gap year'`, `'Kelas 12'`) is a 400. `actions.js`
  keeps numeric `gradeRanges`, so its values must be mapped to the canonical
  strings (or dropped) before they reach the API; `/me`'s `grade: null` is a
  contract change that also belongs in this follow-up (see the Consequences
  bullet on `mapAuthSessionUser`).
- **lms-web mock-api** — `src/lib/mock-api/validation.js` checks
  `academic.grades.includes(record.grade)` against the `academics` list in
  `src/data/mock.js`, which holds numbers for SD/SMP/SMA and strings for
  `Gap Year` / `Umum`; `queries.js` compares with `normalize()`. So the mock
  store mixes numeric and string grades and is looser than the API it stands in
  for.
- **lms-web admin tryout page** — `src/app/admin/tryouts/page.jsx` offers SD
  grades `1`–`6` and its client guard allows `grade >= 1` for SD, while the
  vocabulary is `4`–`6`. A tryout saved with SD `1`–`3` gets a 400 from
  `CreateTryoutDto`/`UpdateTryoutDto` ("Tingkat kelas tidak dikenal."). The
  page must drop `1`–`3` (out of scope for this backend ticket, required
  frontend follow-up for #34). The mismatch is bidirectional: the page also has
  no `Gap Year` or `Umum` grade option and no `Umum` level option, while the
  vocabulary allows `Gap Year` (SMA), `Umum` (Umum) and the `Umum` level — so
  it cannot represent every value the API accepts. The page must be brought to
  the vocabulary, not just trimmed.

None of this is enforced by a database constraint on `tryouts` yet, so a legacy
row can still hold a value the API would refuse today; see the `tryouts.grade`
bullet above.

## Related

ADR-0001 (one baseline migration). The classes table (#42) consumes
`src/common/grades.ts` and `matchStudentToClass`; the enrollment model (#43)
and the question vocabulary (#36) keep their own ADRs. The required lms-web
follow-up (numeric grades in forms, the admin tryout page's SD `1`–`6` and its
missing `Gap Year`/`Umum`/`Umum`-level options, the `/me` `grade: null`
consumer) is part of #34's tracking.
