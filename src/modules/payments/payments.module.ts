import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';
import { VouchersController } from './vouchers.controller';
import { VouchersService } from './vouchers.service';

@Module({
  controllers: [PaymentsController, VouchersController, TransactionsController],
  providers: [PaymentsService, VouchersService, TransactionsService],
  exports: [PaymentsService, VouchersService, TransactionsService],
})
export class PaymentsModule {}
