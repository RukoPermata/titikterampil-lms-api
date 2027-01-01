import {
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { tryoutsTable } from './tryouts.schema';
import { usersTable } from './users.schema';

// Status pembayaran satu transaksi. Kosakatanya sama persis dengan mock
// frontend (`transactionStatuses`) dan halaman admin transaksi, jadi layar
// transaksi bisa memakainya tanpa penerjemah (#39).
// - `Menunggu`  : transaksi dibuat, paket berbayar masih terkunci.
// - `Berhasil`  : sudah dikonfirmasi (manual admin sekarang, gateway nanti) —
//                 satu-satunya status yang membuka paket berbayar.
// - `Gagal`     : pembayaran ditolak.
// - `Kedaluwarsa`: batas waktu pembayaran lewat.
export const transactionStatusEnum = pgEnum('transaction_status', [
  'Menunggu',
  'Berhasil',
  'Gagal',
  'Kedaluwarsa',
]);

// Transaksi pembelian satu paket berbayar oleh satu peserta (PIC: Fityah).
// Satu baris transaksi berstatus `Berhasil` = hak akses peserta itu ke paket
// itu; penggantinya nanti gateway (mis. Midtrans) mengisi `provider` dan
// `external_id` serta mengonfirmasi lewat webhook, tanpa mengubah bentuk
// tabel maupun gerbang hak aksesnya (#39).
export const transactionsTable = pgTable(
  'transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    tryoutId: integer('tryout_id')
      .notNull()
      .references(() => tryoutsTable.id, { onDelete: 'cascade' }),
    // Nominal yang harus dibayar (rupiah bulat), dibekukan saat transaksi dibuat.
    amount: integer('amount').notNull(),
    // Nama metode bayar yang dipilih peserta, mis. `GoPay / QRIS`; jenis
    // mesin pembacanya (`qris`, `bank_transfer`) belum dipakai karena belum
    // ada gateway.
    paymentMethod: varchar('payment_method', { length: 50 }),
    status: transactionStatusEnum('status').notNull().default('Menunggu'),
    // Jejak konfirmasi manual admin; `confirmedBy` null bila dikonfirmasi
    // gateway kelak (yang mengisi `provider` + `externalId`).
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedBy: uuid('confirmed_by').references(() => usersTable.id, {
      onDelete: 'set null',
    }),
    // Seam gateway: kosong selama konfirmasi manual; gateway nanti mengisi
    // nama penyedia dan id transaksinya sendiri.
    provider: varchar('provider', { length: 30 }),
    externalId: varchar('external_id', { length: 255 }),
    // Catatan admin (alasan penolakan, nomor referensi transfer manual).
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Gerbang hak akses mencari transaksi `Berhasil` milik satu peserta pada
    // satu paket; daftar admin menyaring per peserta/paket.
    index('transactions_student_tryout').on(t.studentId, t.tryoutId),
    index('transactions_status').on(t.status),
  ],
);

export type Transaction = typeof transactionsTable.$inferSelect;
export type NewTransaction = typeof transactionsTable.$inferInsert;
export type TransactionStatus =
  (typeof transactionStatusEnum.enumValues)[number];
