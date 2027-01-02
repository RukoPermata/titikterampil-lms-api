import { Module } from '@nestjs/common';
import { ClassesModule } from '../classes/classes.module';
import { ClassResultsController } from './results.controller';
import { ResultsService } from './results.service';
import { TeacherClassesController } from './teacher-classes.controller';

// Modul rekap hasil & monitoring kelas (#47) — baca saja, tanpa tabel baru.
// Mengimpor `ClassesModule` karena daftar kelas yang diajar dan daftar peserta
// kelas (`ClassesService.findAll`/`listStudents`, ADR-0004) sudah dimiliki
// modul kelas; modul ini tidak menulis tabel apa pun.
@Module({
  imports: [ClassesModule],
  controllers: [TeacherClassesController, ClassResultsController],
  providers: [ResultsService],
  exports: [ResultsService],
})
export class ResultsModule {}
