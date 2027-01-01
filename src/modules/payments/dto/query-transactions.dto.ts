import { IsIn, IsOptional, IsString } from 'class-validator';

/** Status transaksi yang diterima API, sama dengan enum `transaction_status`. */
export const ALLOWED_TRANSACTION_STATUSES = [
  'Menunggu',
  'Berhasil',
  'Gagal',
  'Kedaluwarsa',
] as const;
export type TransactionStatus = (typeof ALLOWED_TRANSACTION_STATUSES)[number];

/**
 * Filter daftar transaksi. `status` sudah tervalidasi DTO saat lewat HTTP;
 * layanan tetap memeriksa ulang karena dipanggil langsung oleh tes dan modul
 * lain.
 */
export interface TransactionFilters {
  q?: string;
  status?: string;
  studentId?: string;
  tryoutId?: string;
}

/** Query filter opsional untuk daftar transaksi (admin), mengikuti `transactionsQuery` frontend. */
export class QueryTransactionsDto {
  @IsOptional()
  @IsIn(ALLOWED_TRANSACTION_STATUSES, {
    message:
      'Status harus salah satu dari "Menunggu", "Berhasil", "Gagal", atau "Kedaluwarsa".',
  })
  status?: TransactionStatus;

  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsString()
  studentId?: string;

  @IsOptional()
  @IsString()
  tryoutId?: string;
}
