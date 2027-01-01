import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard, Roles, RolesGuard } from '../../common/auth';
import { PaymentsService } from './payments.service';

@Controller('payments')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get('status')
  getStatus() {
    return this.paymentsService.getModuleInfo();
  }
}
