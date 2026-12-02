import { Transform } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../auth/password.js';
import { RequiredText } from '../common/text-fields.js';
import { STAFF_ROLES, type StaffRole } from './user-rules.js';

const lowerCase = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export const USER_STATUSES = ['active', 'invited', 'disabled'] as const;

export class ListUsersQueryDto {
  @IsOptional()
  @IsIn(USER_STATUSES)
  status?: (typeof USER_STATUSES)[number];
}

export class CreateUserDto {
  @Transform(lowerCase)
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email: string;

  @RequiredText(200)
  name: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one role.' })
  @ArrayUnique()
  @IsIn(STAFF_ROLES, { each: true, message: 'Choose roles from the list.' })
  roles: StaffRole[];
}

export class UpdateUserDto {
  @Transform(lowerCase)
  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email?: string;

  @RequiredText(200, true)
  name?: string;

  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one role.' })
  @ArrayUnique()
  @IsIn(STAFF_ROLES, { each: true, message: 'Choose roles from the list.' })
  roles?: StaffRole[];
}

/** Choosing a password from an invitation or reset link. The token travels in the URL path. */
export class AcceptInvitationDto {
  // Not trimmed: sign-in compares the password exactly as typed.
  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH, {
    message: `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
  })
  @MaxLength(MAX_PASSWORD_LENGTH)
  password: string;
}
