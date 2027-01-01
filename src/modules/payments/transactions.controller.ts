import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  AuthGuard,
  type AuthenticatedUser,
  CurrentUser,
  Roles,
  RolesGuard,
} from '../../common/auth';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { QueryTransactionsDto } from './dto/query-transactions.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { TransactionsService } from './transactions.service';

/**
 * Endpoint transaksi paket berbayar (#39).
 *
 * - Admin: `GET /transactions`, `GET /transactions/:id`,
 *   `POST /transactions` (atas nama peserta), `POST /transactions/:id/confirm`
 *   (konfirmasi manual pembayaran — satu-satunya pembuka paket berbayar) dan
 *   `PATCH /transactions/:id`.
 * - Peserta: `POST /transactions` (membeli paket berbayar untuk diri sendiri;
 *   transaksi baru berstatus `Menunggu`, paket tetap terkunci) dan
 *   `GET /transactions` (hanya transaksinya sendiri).
 *
 * `POST /transactions` dibagi admin dan peserta tanpa saling menimpa: layanan
 * memeriksa ulang peran pemanggil terhadap `studentId` di body.
 */
@Controller('transactions')
@UseGuards(AuthGuard, RolesGuard)
export class TransactionsController {
  constructor(private readonly transactionsService: TransactionsService) {}

  /** Admin: seluruh transaksi (berfilter); peserta: hanya transaksinya sendiri. */
  @Get()
  findAll(
    @Query() query: QueryTransactionsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (user.role === 'admin') return this.transactionsService.findAll(query);
    return this.transactionsService.findMine(user.id);
  }

  /** Admin: detail satu transaksi. */
  @Roles('admin')
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.transactionsService.findOne(id);
  }

  /** Peserta (untuk dirinya) atau admin (atas nama peserta): catat transaksi pembelian. */
  @Post()
  create(
    @Body() dto: CreateTransactionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.transactionsService.create(dto, {
      id: user.id,
      role: user.role,
    });
  }

  /** Admin: konfirmasi manual pembayaran — membuka paket berbayar peserta. */
  @Roles('admin')
  @Post(':id/confirm')
  @HttpCode(200)
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.transactionsService.confirm(id, {
      id: user.id,
      role: user.role,
    });
  }

  /** Admin: ubah status/catatan transaksi. */
  @Roles('admin')
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTransactionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.transactionsService.update(id, dto, {
      id: user.id,
      role: user.role,
    });
  }
}
