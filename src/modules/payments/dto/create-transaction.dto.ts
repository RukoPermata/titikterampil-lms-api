import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
} from 'class-validator';

/**
 * Peserta membeli satu paket berbayar: transaksi baru terbuka dengan status
 * `Menunggu` dan nominal mengikuti harga paket (bukan dari browser). Admin
 * boleh menyebut `studentId` untuk mencatat pembelian atas nama peserta;
 * peserta selalu memakai identitas sesinya sendiri.
 */
export class CreateTransactionDto {
  @IsOptional()
  @IsUUID()
  studentId?: string;

  @IsInt()
  @Min(1)
  tryoutId: number;

  @IsOptional()
  @IsString()
  @Length(1, 50)
  paymentMethod?: string;
}
