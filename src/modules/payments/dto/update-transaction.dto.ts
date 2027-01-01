import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  ALLOWED_TRANSACTION_STATUSES,
  type TransactionStatus,
} from './query-transactions.dto';

/**
 * Perubahan status transaksi oleh admin. Menetapkan `Berhasil` sama dengan
 * mengonfirmasi pembayaran (jalur `POST /transactions/:id/confirm`), lengkap
 * dengan `confirmedAt` dan `confirmedBy`.
 */
export class UpdateTransactionDto {
  @IsOptional()
  @IsIn(ALLOWED_TRANSACTION_STATUSES, {
    message:
      'Status harus salah satu dari "Menunggu", "Berhasil", "Gagal", atau "Kedaluwarsa".',
  })
  status?: TransactionStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
