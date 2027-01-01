import { Module } from '@nestjs/common';
import { AssignmentsController } from './assignments.controller';
import { AssignmentsService } from './assignments.service';
import { ClassAssignmentsController } from './class-assignments.controller';

// Modul tugas kelas, pengumpulan peserta, dan penilaiannya (#45, #46).
// Terpisah dari `ClassesModule`, `MaterialsModule`, dan `GradingModule`: dua
// kelompok rute (sub-rute kelas `/api/classes/:id/assignments` dan rute tugas
// `/api/assignments/:id`) berbagi satu layanan, termasuk aturan keanggotaan
// peserta (ADR-0004) untuk pengumpulan dan aturan penilaian (#46).
// `GradingModule` (antrean esai tryout) sengaja **tidak** disentuh.
@Module({
  controllers: [ClassAssignmentsController, AssignmentsController],
  providers: [AssignmentsService],
  exports: [AssignmentsService],
})
export class AssignmentsModule {}
