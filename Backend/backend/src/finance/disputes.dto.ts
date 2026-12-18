import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../common/pagination.dto.js';
import { OptionalText, RequiredText, trim } from '../common/text-fields.js';
import { DISPUTE_CATEGORIES, type DisputeCategory } from './finance-rules.js';

/**
 * Opens a dispute on exactly one issued invoice or one shipment. The party defaults to the
 * invoice's or shipment's customer; a shipment dispute may instead be with its carrier or agent.
 */
export class OpenDisputeDto {
  @IsOptional()
  @IsInt({ message: 'Send the invoice id as a whole number.' })
  @Min(1)
  invoiceId?: number;

  @OptionalText(40)
  shipmentReference?: string | null;

  @IsOptional()
  @IsInt({ message: 'Send the party id as a whole number.' })
  @Min(1)
  partyId?: number;

  /** Defaults to `billing` for an invoice; required for a shipment. */
  @IsOptional()
  @IsIn(DISPUTE_CATEGORIES, {
    message: 'Choose billing, cargo claim, customs query, service or other.',
  })
  category?: DisputeCategory;

  @RequiredText(1000)
  reason: string;
}

export class ResolveDisputeDto {
  @RequiredText(1000)
  resolution: string;
}

export class ListDisputesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['open', 'resolved'])
  status?: 'open' | 'resolved';

  @IsOptional()
  @IsIn(['invoice', 'shipment'])
  subject?: 'invoice' | 'shipment';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  partyId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  invoiceId?: number;

  /** A shipment reference. */
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(40)
  shipment?: string;
}
