import { Module } from '@nestjs/common';
import { MaterialsController } from './materials.controller';
import { MaterialsService } from './materials.service';

// Modul materi kelas (#44). Terpisah dari `ClassesModule` karena ukurannya
// sendiri dan aturan aksesnya berbeda (pengajar boleh menulis kelasnya,
// bukan hanya admin); controller-nya tetap berprefix `classes` supaya URL-nya
// sub-rute kelas.
@Module({
  controllers: [MaterialsController],
  providers: [MaterialsService],
  exports: [MaterialsService],
})
export class MaterialsModule {}
