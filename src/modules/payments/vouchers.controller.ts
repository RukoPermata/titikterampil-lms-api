import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, Roles, RolesGuard } from '../../common/auth';
import { CreateVoucherDto } from './dto/create-voucher.dto';
import { RedeemVoucherDto } from './dto/redeem-voucher.dto';
import { UpdateVoucherDto } from './dto/update-voucher.dto';
import { VouchersService } from './vouchers.service';

@Controller('vouchers')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin')
export class VouchersController {
  constructor(private readonly vouchersService: VouchersService) {}

  @Get()
  findAll(
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('code') code?: string,
    @Query('tryoutId') tryoutId?: string,
  ) {
    return this.vouchersService.findAll({ q, status, code, tryoutId });
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.vouchersService.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateVoucherDto) {
    return this.vouchersService.create(dto);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVoucherDto,
  ) {
    return this.vouchersService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.vouchersService.remove(id);
  }

  /**
   * Penukaran voucher oleh peserta (#40). `@Roles('admin', 'student')` di
   * handler menimpa `@Roles('admin')` tingkat kelas: manajemen voucher tetap
   * admin saja, penukaran boleh dilakukan pemilik sesi peserta. Pengajar
   * tetap ditolak 403.
   */
  @Roles('admin', 'student')
  @Post('redeem')
  @HttpCode(200)
  redeem(@Body() dto: RedeemVoucherDto) {
    return this.vouchersService.redeem(dto.code);
  }
}
