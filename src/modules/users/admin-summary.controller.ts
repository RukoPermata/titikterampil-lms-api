import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard, Roles, RolesGuard } from '../../common/auth';
import { UsersService } from './users.service';

/** Endpoint ringkasan eksekutif Dashboard Admin (Layar 22). PIC: Rayazka Aris. */
@Controller('admin')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin')
export class AdminSummaryController {
  constructor(private readonly usersService: UsersService) {}

  /** @returns {Promise<Object>} Ringkasan statistik admin dari database. */
  @Get('summary')
  getSummary() {
    return this.usersService.getAdminSummary();
  }
}
