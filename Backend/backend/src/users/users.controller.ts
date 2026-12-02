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
  Public,
  RequirePermission,
} from '../auth/auth.decorators.js';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import {
  AcceptInvitationDto,
  CreateUserDto,
  ListUsersQueryDto,
  UpdateUserDto,
} from './users.dto.js';
import { USERS_MANAGE, UsersService } from './users.service.js';

/** Staff accounts (Phase 4A): administrators and management, with admin-only safeguards. */
@RequirePermission(USERS_MANAGE)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@Query() query: ListUsersQueryDto) {
    return this.users.list(query);
  }

  @Get('roles')
  roles() {
    return this.users.roles();
  }

  @Get(':id')
  getOne(@Param('id', ParseIdPipe) id: number) {
    return this.users.getOne(id);
  }

  /** Returns the account and its setup link's token, once. */
  @Post()
  create(@Body() dto: CreateUserDto, @CurrentUser() user: Principal) {
    return this.users.create(dto, user);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateUserDto,
    @CurrentUser() user: Principal,
  ) {
    return this.users.update(id, dto, user);
  }

  @Post(':id/disable')
  @HttpCode(200)
  disable(
    @Param('id', ParseIdPipe) id: number,
    @CurrentUser() user: Principal,
  ) {
    return this.users.disable(id, user);
  }

  @Post(':id/enable')
  @HttpCode(200)
  enable(@Param('id', ParseIdPipe) id: number, @CurrentUser() user: Principal) {
    return this.users.enable(id, user);
  }

  @Post(':id/invitation')
  @HttpCode(200)
  resendInvitation(
    @Param('id', ParseIdPipe) id: number,
    @CurrentUser() user: Principal,
  ) {
    return this.users.resendInvitation(id, user);
  }

  @Post(':id/password-reset')
  @HttpCode(200)
  passwordReset(
    @Param('id', ParseIdPipe) id: number,
    @CurrentUser() user: Principal,
  ) {
    return this.users.passwordReset(id, user);
  }
}

/** Public: the setup and reset links. The token is the only credential, so it is never logged. */
@Controller('auth/links')
export class AccountLinksController {
  constructor(private readonly users: UsersService) {}

  @Public()
  @Get(':token')
  preview(@Param('token') token: string) {
    return this.users.previewLink(token);
  }

  @Public()
  @Post(':token')
  @HttpCode(200)
  accept(@Param('token') token: string, @Body() dto: AcceptInvitationDto) {
    return this.users.acceptLink(token, dto.password);
  }
}
