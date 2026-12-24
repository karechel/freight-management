import { Module } from '@nestjs/common';
import { CreditModule } from '../credit/credit.module.js';
import { ReferencesModule } from '../references/references.module.js';
import { DisputesService } from './disputes.service.js';
import {
  DisputesController,
  InvoicesController,
  PaymentsController,
} from './finance.controllers.js';
import { InvoicesService } from './invoices.service.js';
import { PaymentsService } from './payments.service.js';

/** Phase 4B: invoices, credit notes, payments and allocations, and disputes. */
@Module({
  imports: [ReferencesModule, CreditModule],
  controllers: [InvoicesController, PaymentsController, DisputesController],
  providers: [InvoicesService, PaymentsService, DisputesService],
})
export class FinanceModule {}
