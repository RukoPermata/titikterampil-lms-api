import { BadRequestException } from '@nestjs/common';
import type { MaterialType } from '../../database/schema';

/** Kosakata jenis materi, sama dengan enum `material_type` di basis data. */
export const MATERIAL_TYPES: readonly MaterialType[] = [
  'text',
  'document',
  'video',
];

/** Pesan galat jenis materi di luar `text|document|video`. */
export const MATERIAL_TYPE_MESSAGE =
  'Jenis materi harus teks, dokumen, atau tautan video.';

/** Pesan galat isi materi `text` yang kosong. */
export const MATERIAL_CONTENT_MESSAGE = 'Isi materi teks wajib diisi.';

/**
 * Pesan galat tautan materi `document`/`video` yang kosong atau bukan
 * http/https. `javascript:` dan skema lain ditolak — tautan materi dibuka
 * langsung di peramban peserta, jadi hanya http/https yang aman.
 */
export const MATERIAL_URL_MESSAGE =
  'Tautan materi harus berupa alamat http atau https.';

/** Batas atas `position` — kolom `integer` Postgres; lebih dari ini → 500. */
export const MAX_POSITION = 2147483647;

/** Pesan galat urutan materi di luar bilangan bulat ≥ 0. */
export const MATERIAL_POSITION_MESSAGE =
  'Urutan materi harus berupa bilangan bulat 0 atau lebih.';

/** Pesan galat judul materi, sama panjangnya dengan judul kelas (#42). */
export const MATERIAL_TITLE_MESSAGE = 'Judul materi harus 3–255 karakter.';

/**
 * Memeriksa nilai jenis materi. Dipakai DTO (`@IsIn`) dan layanan — layanan
 * juga memeriksanya karena `findAll` dan `create` bisa dipanggil langsung
 * tanpa lewat HTTP (pola `ClassesService.findAll`).
 * @param value Nilai mentah dari klien.
 * @returns `true` bila `value` salah satu dari `text`, `document`, `video`.
 */
export function isMaterialType(value: unknown): value is MaterialType {
  return (
    typeof value === 'string' &&
    (MATERIAL_TYPES as readonly string[]).includes(value)
  );
}

/**
 * Menormalkan dan memeriksa tautan materi: harus URL http/https yang bisa
 * diurai. `javascript:`, `data:`, alamat relatif, dan teks bukan URL ditolak
 * (mengembalikan `null`).
 * @param value Tautan mentah dari klien.
 * @returns Tautan yang sudah di-trim, atau `null` bila bukan http/https.
 */
export function normalizeMaterialUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? trimmed
      : null;
  } catch {
    return null;
  }
}

/**
 * Isi materi yang sudah sah menurut jenisnya: `text` membawa `content` tanpa
 * `url`; `document`/`video` membawa `url` http/https dan `content` opsional.
 */
type MaterialPayload = {
  type: MaterialType;
  content: string | null;
  url: string | null;
};

/**
 * Memeriksa pasangan jenis ↔ isi/tautan satu materi dan mengembalikan isi
 * yang sudah dinormalkan.
 *
 * Aturan (tiket #44, TODO `saveMaterial` di frontend):
 * - `text`     : `content` wajib (setelah trim); `url` diabaikan → `null`.
 * - `document` : `url` wajib http/https; `content` boleh (pengantar).
 * - `video`    : `url` wajib http/https; `content` boleh (pengantar).
 *
 * @param type Jenis materi yang sudah dikenal.
 * @param content Isi teks mentah (boleh kosong/`null`).
 * @param url Tautan mentah (boleh kosong/`null`).
 * @returns Isi materi siap simpan.
 * @throws BadRequestException 400 bila `text` tanpa isi atau tautan bukan http/https.
 */
export function resolveMaterialContent(
  type: MaterialType,
  content?: string | null,
  url?: string | null,
): MaterialPayload {
  const teks = typeof content === 'string' ? content.trim() : '';
  const tautanMentah = typeof url === 'string' ? url.trim() : '';

  if (type === 'text') {
    if (!teks) {
      throw new BadRequestException(MATERIAL_CONTENT_MESSAGE);
    }
    // Tautan pada materi teks tidak dipakai layar mana pun; disimpan kosong
    // supaya tidak ada dua sumber isi untuk satu baris.
    return { type, content: teks, url: null };
  }

  const tautan = normalizeMaterialUrl(tautanMentah);
  if (!tautan) {
    throw new BadRequestException(MATERIAL_URL_MESSAGE);
  }
  return { type, content: teks ? teks : null, url: tautan };
}
