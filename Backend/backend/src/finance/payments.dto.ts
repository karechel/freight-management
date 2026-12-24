import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../common/pagination.dto.js';
import { OptionalText, RequiredText, trim } from '../common/text-fields.js';
import { MONEY_PATTERN } from '../parties/party-rules.js';
import { DATE_MESSAGE, DATE_PATTERN } from './invoices.dto.js';

const ISO_MESSAGE = 'Send the time as an ISO 8601 date and time.';
const MONEY_MESSAGE =
  'Enter an amount with up to 2 decimal places, without commas.';
export const MAX_ALLOCATIONS = 50;

export const PAYMENT_METHODS = ['cheque', 'bank_transfer'] as const;
export const PAYMENT_STATUSES = [
  'received',
  'cleared',
  'bounced',
  'cancelled',
] as const;

export class AllocationDto {
  @IsInt({ message: 'Select the invoice.' })
  @Min(1)
  invoiceId: number;

  @IsString({ message: 'Send the amount as a decimal string.' })
  @Matches(MONEY_PATTERN, { message: MONEY_MESSAGE })
  amount: string;
}

/**
 * A cheque or bank transfer received from a customer (M-Pesa is out of scope). A bank transfer
 * needs the bank's reference and counts as cleared when recorded; a cheque needs its number and
 * bank and is cleared or bounced later.
 */
export class CreatePaymentDto {
  @IsInt({ message: 'Select the customer.' })
  @Min(1)
  customerId: number;

  @IsIn(PAYMENT_METHODS, { message: 'Choose cheque or bank transfer.' })
  method: (typeof PAYMENT_METHODS)[number];

  @IsString({ message: 'Send the amount as a decimal string.' })
  @Matches(MONEY_PATTERN, { message: MONEY_MESSAGE })
  amount: string;

  @IsISO8601({ strict: true }, { message: ISO_MESSAGE })
  receivedAt: string;

  /** The bank's transaction reference (required for bank transfers). */
  @OptionalText(80)
  externalReference?: string | null;

  @OptionalText(40)
  chequeNumber?: string | null;

  @OptionalText(80)
  chequeBank?: string | null;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  chequeDate?: string | null;

  @OptionalText(1000)
  notes?: string | null;

  /** Invoices this payment settles, now; the rest stays as customer credit. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ALLOCATIONS)
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  allocations?: AllocationDto[];
}

export class AllocatePaymentDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one invoice.' })
  @ArrayMaxSize(MAX_ALLOCATIONS)
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  allocations: AllocationDto[];
}

export class ClearPaymentDto {
  /** Defaults to now. */
  @IsOptional()
  @IsISO8601({ strict: true }, { message: ISO_MESSAGE })
  clearedAt?: string;
}

export class BouncePaymentDto {
  @RequiredText(500)
  reason: string;

  /** Defaults to now. */
  @IsOptional()
  @IsISO8601({ strict: true }, { message: ISO_MESSAGE })
  bouncedAt?: string;
}

export class ListPaymentsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  customerId?: number;

  @IsOptional()
  @IsIn(PAYMENT_STATUSES)
  status?: (typeof PAYMENT_STATUSES)[number];

  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  method?: (typeof PAYMENT_METHODS)[number];

  /** `yes`: counted payments with money not yet allocated to invoices. */
  @IsOptional()
  @IsIn(['yes'])
  unallocated?: 'yes';

  /** `no`: counted, cleared payments not yet matched to the bank statement. */
  @IsOptional()
  @IsIn(['no'])
  reconciled?: 'no';

  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}
