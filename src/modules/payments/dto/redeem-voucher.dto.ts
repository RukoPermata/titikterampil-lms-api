import { IsString, Length, Matches } from 'class-validator';
import { Transform } from 'class-transformer';

/**
 * Penukaran satu kode voucher oleh peserta (#40). Kode dibersihkan dari spasi
 * berlebih dan dinormalkan ke huruf kapital, sama seperti `create` menyimpan
 * kode voucher, jadi `promo2026 ` dan `PROMO2026` adalah voucher yang sama.
 */
export class RedeemVoucherDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Length(3, 20)
  @Matches(/^[A-Za-z0-9_-]+$/, {
    message:
      'Kode voucher hanya boleh berisi huruf, angka, tanda strip (-), atau garis bawah (_).',
  })
  code: string;
}
