import { Module } from '@nestjs/common';
import { CbtController } from './cbt.controller';
import {
  asLoadAuthorizedExam,
  CbtPackageProvider,
} from './cbt-package.provider';
import { CBT_PACKAGE_ACCESS, CbtService } from './cbt.service';

@Module({
  controllers: [CbtController],
  providers: [
    CbtService,
    CbtPackageProvider,
    {
      // Sumber paket ujian yang selama ini belum punya pemasok. Penyedia
      // membaca tabel paket dan bank soal lewat transaksi percobaan yang
      // diberikan `CbtService`; kontraknya `LoadAuthorizedExam` di
      // `cbt.service.ts`. Metodenya diikat jadi fungsi karena
      // `CBT_PACKAGE_ACCESS` bertipe fungsi murni.
      provide: CBT_PACKAGE_ACCESS,
      inject: [CbtPackageProvider],
      useFactory: asLoadAuthorizedExam,
    },
  ],
  exports: [CbtService, CbtPackageProvider],
})
export class CbtModule {}
