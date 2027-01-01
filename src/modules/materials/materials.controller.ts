import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  AuthGuard,
  CurrentUser,
  Roles,
  RolesGuard,
  type AuthenticatedUser,
} from '../../common/auth';
import { CreateMaterialDto } from './dto/create-material.dto';
import { UpdateMaterialDto } from './dto/update-material.dto';
import { MaterialsService } from './materials.service';

/**
 * Endpoint materi kelas (#44) — sub-rute `/api/classes/:id/materials`.
 *
 * Prefix-nya `classes` (bukan `materials`) karena materi selalu milik satu
 * kelas: rute bersarang membuat `:id` kelas wajib ada di setiap panggilan, dan
 * layar peserta (#44) serta layar pengajar (#47) sudah membuka kelasnya lebih
 * dulu. Controller ini sengaja terpisah dari `ClassesController` supaya modul
 * kelas (#42/#43) tidak ikut membesar; aturan aksesnya tetap satu bahasa.
 *
 * - **Baca** (`GET`): sesi mana pun — sama dengan `GET /api/classes/:id`.
 * - **Tulis** (`POST`/`PATCH`/`DELETE`): pengajar pemilik kelas atau admin;
 *   `@Roles('teacher', 'admin')` menolak peserta 403 di guard, lalu layanan
 *   menolak pengajar kelas lain 403 dengan memeriksa `classes.teacher_id`.
 *
 * Bentuk respons mengikuti modul kelas: `{ status: 'success', data }` untuk
 * GET/POST/PATCH, dan `{ message, data }` untuk DELETE.
 */
@Controller('classes')
@UseGuards(AuthGuard, RolesGuard)
export class MaterialsController {
  constructor(private readonly materialsService: MaterialsService) {}

  // GET /api/classes/:id/materials — materi kelas, terurut position.
  @Get(':id/materials')
  async findAll(@Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.materialsService.findAll(id);
    return { status: 'success', data: rows };
  }

  // POST /api/classes/:id/materials — pengajar pemilik kelas atau admin.
  @Roles('teacher', 'admin')
  @Post(':id/materials')
  async create(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateMaterialDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.materialsService.create(id, dto, user);
    return { status: 'success', data: row };
  }

  // PATCH /api/classes/:id/materials/:materialId — termasuk `position` untuk
  // menata urutan; tidak ada endpoint reorder terpisah.
  @Roles('teacher', 'admin')
  @Patch(':id/materials/:materialId')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('materialId', ParseUUIDPipe) materialId: string,
    @Body() dto: UpdateMaterialDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const row = await this.materialsService.update(id, materialId, dto, user);
    return { status: 'success', data: row };
  }

  // DELETE /api/classes/:id/materials/:materialId
  @Roles('teacher', 'admin')
  @Delete(':id/materials/:materialId')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('materialId', ParseUUIDPipe) materialId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.materialsService.remove(id, materialId, user);
  }
}
