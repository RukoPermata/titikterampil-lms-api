import { Module } from '@nestjs/common';
import { AssignmentsController } from './assignments.controller';
import { AssignmentsService } from './assignments.service';
import { ClassAssignmentsController } from './class-assignments.controller';

// Modul tugas kelas & pengumpulan peserta (#45). Terpisah dari `ClassesModule`
// dan `MaterialsModule` karena ukurannya sendiri: dua kelompok rute (sub-rute
// kelas `/api/classes/:id/assignments` dan rute tugas `/api/assignments/:id`)
// berbagi satu layanan, termasuk aturan keanggotaan peserta (ADR-0004) untuk
// pengumpulan. Penilaian pengumpulan (nilai + umpan balik) milik tiket #46.
@Module({
  controllers: [ClassAssignmentsController, AssignmentsController],
  providers: [AssignmentsService],
  exports: [AssignmentsService],
})
export class AssignmentsModule {}
