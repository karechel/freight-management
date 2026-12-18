import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PERCENT_PATTERN, QUANTITY_PATTERN } from '../common/decimal-fields.js';
import { PaginationQueryDto } from '../common/pagination.dto.js';
import { OptionalText, RequiredText, trim } from '../common/text-fields.js';
import { MONEY_PATTERN } from '../parties/party-rules.js';
import { MAX_LINES } from '../quotations/quotation-rules.js';
import {
  TAX_CATEGORIES,
  type TaxCategory,
} from '../quotations/quotations.dto.js';
import { INVOICE_STATES, type InvoiceState } from './finance-rules.js';

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const DATE_MESSAGE = 'Enter a date as YYYY-MM-DD.';
const present = (_: object, value: unknown) => value !== undefined;

class LineFieldsDto {
  @RequiredText(200)
  description: string;

  @IsString({ message: 'Send the quantity as a decimal string.' })
  @Matches(QUANTITY_PATTERN, {
    message: 'Enter a quantity with up to 3 decimal places.',
  })
  quantity: string;

  @IsString({ message: 'Send the unit price as a decimal string.' })
  @Matches(MONEY_PATTERN, {
    message: 'Enter an amount with up to 2 decimal places, without commas.',
  })
  unitPrice: string;

  /** Defaults to the charge type's tax category, or `standard` without one. */
  @IsOptional()
  @IsIn(TAX_CATEGORIES)
  taxCategory?: TaxCategory;

  @IsString({ message: 'Send the tax rate as a decimal string.' })
  @Matches(PERCENT_PATTERN, { message: 'Enter a rate such as 0 or 16.' })
  taxRate: string;
}

export class InvoiceLineDto extends LineFieldsDto {
  @IsOptional()
  @IsInt({ message: 'Send the charge type id as a whole number.' })
  @Min(1)
  chargeTypeId?: number | null;

  /** A cost paid on the customer's behalf (duty, port charges). Defaults from the charge type. */
  @IsOptional()
  @IsBoolean({ message: 'Send true or false.' })
  isDisbursement?: boolean;
}

/** Credit note lines have no charge type; the tax category defaults to `standard`. */
export class CreditNoteLineDto extends LineFieldsDto {
  /** The invoice line being credited, when the credit is for one line. */
  @IsOptional()
  @IsInt({ message: 'Send the invoice line id as a whole number.' })
  @Min(1)
  invoiceLineId?: number | null;
}

/** A draft invoice for a shipment, prefilled from its accepted quotation when it is the first. */
export class CreateInvoiceDto {
  @RequiredText(40)
  shipmentReference: string;

  @OptionalText(1000)
  notes?: string | null;
}

export class UpdateInvoiceDto {
  /** When sent, replaces every line. A draft may have no lines yet. */
  @ValidateIf(present)
  @IsArray()
  @ArrayMaxSize(MAX_LINES, {
    message: `Use ${MAX_LINES} line items or fewer.`,
  })
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines?: InvoiceLineDto[];

  @OptionalText(1000)
  notes?: string | null;
}

/**
 * Sent after a credit-limit warning when issuing (repository owner, 2026-12-03): proceed (needs
 * `credit.override`) or stop. There is no approval request: the work has already been done.
 */
export class InvoiceCreditDecisionDto {
  @IsIn(['proceed', 'blocked'], { message: 'Choose proceed or blocked.' })
  decision: 'proceed' | 'blocked';

  @RequiredText(500)
  reason: string;
}

export class IssueInvoiceDto {
  /** Defaults to today (Nairobi). */
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  issueDate?: string;

  /** Defaults to the issue date plus the customer's payment terms. */
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  dueDate?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => InvoiceCreditDecisionDto)
  creditDecision?: InvoiceCreditDecisionDto;
}

export class ReasonDto {
  @RequiredText(500)
  reason: string;
}

export class CreateCreditNoteDto {
  @RequiredText(500)
  reason: string;

  /** Defaults to today (Nairobi). */
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  issueDate?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one line item.' })
  @ArrayMaxSize(MAX_LINES, {
    message: `Use ${MAX_LINES} line items or fewer.`,
  })
  @ValidateNested({ each: true })
  @Type(() => CreditNoteLineDto)
  lines: CreditNoteLineDto[];
}

export const INVOICE_STATE_FILTERS = [
  ...INVOICE_STATES,
  'outstanding',
] as const;
export type InvoiceStateFilter = InvoiceState | 'outstanding';

export class ListInvoicesQueryDto extends PaginationQueryDto {
  /** A state callers see; `outstanding` means unpaid, part paid or overdue. */
  @IsOptional()
  @IsIn(INVOICE_STATE_FILTERS)
  state?: InvoiceStateFilter;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  customerId?: number;

  /** A shipment reference, e.g. FMS-SEA-2612-0001. */
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(40)
  shipment?: string;

  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}
