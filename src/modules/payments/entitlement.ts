import { ForbiddenException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { DrizzleDB } from '../../database/database.module';
import { transactionsTable } from '../../database/schema/transactions.schema';

/**
 * Handle transaksi Drizzle (parameter callback `db.transaction`). Diturunkan
 * di sini, bukan diimpor dari modul lain, supaya payments tidak bergantung
 * pada cbt — pemanggilnya (penyedia paket CBT) cukup mengoper `tx` yang sama.
 */
export type Tx = Parameters<Parameters<DrizzleDB['transaction']>[0]>[0];

/**
 * Status transaksi yang membuka akses paket berbayar. Satu-satunya status
 * pembuka: `Menunggu`, `Gagal`, dan `Kedaluwarsa` tetap mengunci paket.
 * Gateway nanti (Midtrans Snap/webhook) cukup mengubah transaksi menjadi
 * `Berhasil` — gerbang di bawah tidak perlu diubah (#39).
 */
export const CONFIRMED_TRANSACTION_STATUS = 'Berhasil';

/** Paket berbayar: tidak ditandai gratis, atau berharga > 0. */
export function isPaidPackage(tryout: {
  isFree: boolean;
  price: number;
}): boolean {
  return !tryout.isFree || tryout.price > 0;
}

/**
 * Memeriksa hak akses peserta ke satu paket di dalam transaksi percobaan CBT.
 *
 * Paket gratis (`isFree` true dan `price` 0) selalu terbuka. Paket berbayar
 * terkunci sampai ada satu transaksi `Berhasil` milik peserta itu untuk paket
 * itu; transaksi `Menunggu`, `Gagal`, dan `Kedaluwarsa` tidak membuka apa pun.
 * Pemeriksaan berjalan di `tx` yang sama dengan pembuatan percobaan, jadi
 * keputusan hak akses dan INSERT snapshot-nya melihat data yang sama.
 *
 * @throws ForbiddenException bila paket berbayar belum dibayar.
 */
export async function assertPackageAccess(
  tx: Tx,
  studentId: string,
  tryout: { id: number; isFree: boolean; price: number },
): Promise<void> {
  if (!isPaidPackage(tryout)) return;
  const [confirmed] = await tx
    .select({ id: transactionsTable.id })
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.studentId, studentId),
        eq(transactionsTable.tryoutId, tryout.id),
        eq(transactionsTable.status, CONFIRMED_TRANSACTION_STATUS),
      ),
    )
    .limit(1);
  if (!confirmed)
    throw new ForbiddenException(
      'Paket berbayar belum dibayar. Transaksi untuk paket ini belum dikonfirmasi.',
    );
}
