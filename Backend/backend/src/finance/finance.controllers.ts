import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CurrentUser,
  type Principal,
  RequirePermission,
} from '../auth/auth.decorators.js';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import {
  ListDisputesQueryDto,
  OpenDisputeDto,
  ResolveDisputeDto,
} from './disputes.dto.js';
import { DisputesService } from './disputes.service.js';
import {
  DISPUTES_RESOLVE,
  INVOICES_MANAGE,
  INVOICES_VIEW,
  PAYMENTS_MANAGE,
  PAYMENTS_VIEW,
} from './finance-permissions.js';
import {
  CreateCreditNoteDto,
  CreateInvoiceDto,
  IssueInvoiceDto,
  ListInvoicesQueryDto,
  ReasonDto,
  UpdateInvoiceDto,
} from './invoices.dto.js';
import { InvoicesService } from './invoices.service.js';
import {
  AllocatePaymentDto,
  BouncePaymentDto,
  ClearPaymentDto,
  CreatePaymentDto,
  ListPaymentsQueryDto,
} from './payments.dto.js';
import { PaymentsService } from './payments.service.js';

/** Invoices are addressed by id: a draft has no number until it is issued. */
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @RequirePermission(INVOICES_VIEW)
  @Get()
  list(@Query() query: ListInvoicesQueryDto) {
    return this.invoices.list(query);
  }

  @RequirePermission(INVOICES_VIEW)
  @Get(':id')
  getOne(@Param('id', ParseIdPipe) id: number, @CurrentUser() user: Principal) {
    return this.invoices.getOne(id, user);
  }

  @RequirePermission(INVOICES_MANAGE)
  @Post()
  create(@Body() dto: CreateInvoiceDto, @CurrentUser() user: Principal) {
    return this.invoices.createDraft(dto, user);
  }

  @RequirePermission(INVOICES_MANAGE)
  @Patch(':id')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateInvoiceDto,
    @CurrentUser() user: Principal,
  ) {
    return this.invoices.updateDraft(id, dto, user);
  }

  @RequirePermission(INVOICES_MANAGE)
  @Post(':id/issue')
  @HttpCode(200)
  issue(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: IssueInvoiceDto,
    @CurrentUser() user: Principal,
  ) {
    return this.invoices.issue(id, dto, user);
  }

  @RequirePermission(INVOICES_MANAGE)
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: ReasonDto,
    @CurrentUser() user: Principal,
  ) {
    return this.invoices.cancelDraft(id, dto, user);
  }

  /** Issues a credit note against the invoice; returns the invoice. */
  @RequirePermission(INVOICES_MANAGE)
  @Post(':id/credit-notes')
  createCreditNote(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: CreateCreditNoteDto,
    @CurrentUser() user: Principal,
  ) {
    return this.invoices.createCreditNote(id, dto, user);
  }
}

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @RequirePermission(PAYMENTS_VIEW)
  @Get()
  list(@Query() query: ListPaymentsQueryDto) {
    return this.payments.list(query);
  }

  @RequirePermission(PAYMENTS_VIEW)
  @Get(':id')
  getOne(@Param('id', ParseIdPipe) id: number) {
    return this.payments.getOne(id);
  }

  @RequirePermission(PAYMENTS_MANAGE)
  @Post()
  create(@Body() dto: CreatePaymentDto, @CurrentUser() user: Principal) {
    return this.payments.create(dto, user);
  }

  @RequirePermission(PAYMENTS_MANAGE)
  @Post(':id/allocations')
  @HttpCode(200)
  allocate(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: AllocatePaymentDto,
    @CurrentUser() user: Principal,
  ) {
    return this.payments.allocate(id, dto, user);
  }

  @RequirePermission(PAYMENTS_MANAGE)
  @Post(':id/allocations/:allocationId/remove')
  @HttpCode(200)
  removeAllocation(
    @Param('id', ParseIdPipe) id: number,
    @Param('allocationId', ParseIdPipe) allocationId: number,
    @Body() dto: ReasonDto,
    @CurrentUser() user: Principal,
  ) {
    return this.payments.removeAllocation(id, allocationId, dto, user);
  }

  @RequirePermission(PAYMENTS_MANAGE)
  @Post(':id/clear')
  @HttpCode(200)
  clear(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: ClearPaymentDto,
    @CurrentUser() user: Principal,
  ) {
    return this.payments.clear(id, dto, user);
  }

  @RequirePermission(PAYMENTS_MANAGE)
  @Post(':id/bounce')
  @HttpCode(200)
  bounce(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: BouncePaymentDto,
    @CurrentUser() user: Principal,
  ) {
    return this.payments.bounce(id, dto, user);
  }

  @RequirePermission(PAYMENTS_MANAGE)
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: ReasonDto,
    @CurrentUser() user: Principal,
  ) {
    return this.payments.cancel(id, dto, user);
  }

  @RequirePermission(PAYMENTS_MANAGE)
  @Post(':id/reconcile')
  @HttpCode(200)
  reconcile(
    @Param('id', ParseIdPipe) id: number,
    @CurrentUser() user: Principal,
  ) {
    return this.payments.reconcile(id, user);
  }
}

/**
 * Viewing and opening are checked in the service: invoice disputes follow `invoices.view` and
 * `disputes.invoice.open`, shipment disputes `shipments.view` and `disputes.shipment.open`.
 */
@Controller('disputes')
export class DisputesController {
  constructor(private readonly disputes: DisputesService) {}

  @Get()
  list(@Query() query: ListDisputesQueryDto, @CurrentUser() user: Principal) {
    return this.disputes.list(query, user);
  }

  @Get(':id')
  getOne(@Param('id', ParseIdPipe) id: number, @CurrentUser() user: Principal) {
    return this.disputes.getOne(id, user);
  }

  @Post()
  open(@Body() dto: OpenDisputeDto, @CurrentUser() user: Principal) {
    return this.disputes.open(dto, user);
  }

  @RequirePermission(DISPUTES_RESOLVE)
  @Post(':id/resolve')
  @HttpCode(200)
  resolve(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: ResolveDisputeDto,
    @CurrentUser() user: Principal,
  ) {
    return this.disputes.resolve(id, dto, user);
  }
}
