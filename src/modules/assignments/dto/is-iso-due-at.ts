import { type ValidationOptions, registerDecorator } from 'class-validator';
import { ASSIGNMENT_DUE_AT_MESSAGE, parseDueAt } from '../assignment-rules';

/**
 * Memeriksa bahwa nilai (bila dikirim) adalah tanggal-waktu ISO 8601 dengan
 * zona waktu. Tenggat `null` **sah** — itu cara mengubah tugas bertenggat
 * menjadi tanpa tenggat lewat PATCH, sama seperti `teacherId: null` melepas
 * pengajar kelas (#42). Satu dekorator dipakai bersama oleh
 * `CreateAssignmentDto` dan `UpdateAssignmentDto` supaya pemeriksaan dan pesan
 * galatnya tidak bisa berbeda.
 * @param options Opsi pesan galat class-validator.
 */
export function IsIsoDueAt(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    registerDecorator({
      name: 'isIsoDueAt',
      target: target.constructor,
      propertyName: String(propertyKey),
      options: { message: ASSIGNMENT_DUE_AT_MESSAGE, ...options },
      validator: {
        validate: (value: unknown) =>
          value === null || value === undefined || parseDueAt(value) !== null,
      },
    });
  };
}
