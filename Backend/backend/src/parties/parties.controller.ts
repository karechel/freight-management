import {
  Body,
  Controller,
  Delete,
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
  CreateContactDto,
  CreatePartyDto,
  ListPartiesQueryDto,
  UpdateContactDto,
  UpdatePartyDto,
} from './parties.dto.js';
import { PARTIES_VIEW, PartiesService } from './parties.service.js';

@Controller('parties')
export class PartiesController {
  constructor(private readonly parties: PartiesService) {}

  @RequirePermission(PARTIES_VIEW)
  @Get()
  list(@Query() query: ListPartiesQueryDto, @CurrentUser() user: Principal) {
    return this.parties.list(query, user);
  }

  @RequirePermission(PARTIES_VIEW)
  @Get(':id')
  getOne(@Param('id', ParseIdPipe) id: number, @CurrentUser() user: Principal) {
    return this.parties.getOne(id, user);
  }

  /**
   * Customers need `parties.manage`; agents, suppliers, carriers and transporters need
   * `partners.manage` (Phase 4A). The service checks, as it depends on the roles.
   */
  @Post()
  create(@Body() dto: CreatePartyDto, @CurrentUser() user: Principal) {
    return this.parties.create(dto, user);
  }

  /** Company details need `parties.manage`; billing fields need `parties.billing.manage`. */
  @Patch(':id')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdatePartyDto,
    @CurrentUser() user: Principal,
  ) {
    return this.parties.update(id, dto, user);
  }

  /** Permissions depend on the party's roles; the service checks them. */
  @Post(':id/archive')
  @HttpCode(200)
  archive(
    @Param('id', ParseIdPipe) id: number,
    @CurrentUser() user: Principal,
  ) {
    return this.parties.archive(id, user);
  }

  /** Customers: `parties.manage`. Partners: `partners.restore` (administrators only). */
  @Post(':id/restore')
  @HttpCode(200)
  restore(
    @Param('id', ParseIdPipe) id: number,
    @CurrentUser() user: Principal,
  ) {
    return this.parties.restore(id, user);
  }

  /** Agents, suppliers, carriers and transporters only; `partners.manage`. */
  @Post(':id/deactivate')
  @HttpCode(200)
  deactivate(
    @Param('id', ParseIdPipe) id: number,
    @CurrentUser() user: Principal,
  ) {
    return this.parties.deactivate(id, user);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  reactivate(
    @Param('id', ParseIdPipe) id: number,
    @CurrentUser() user: Principal,
  ) {
    return this.parties.reactivate(id, user);
  }

  @Post(':id/contacts')
  addContact(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: CreateContactDto,
    @CurrentUser() user: Principal,
  ) {
    return this.parties.addContact(id, dto, user);
  }

  @Patch(':id/contacts/:contactId')
  updateContact(
    @Param('id', ParseIdPipe) id: number,
    @Param('contactId', ParseIdPipe) contactId: number,
    @Body() dto: UpdateContactDto,
    @CurrentUser() user: Principal,
  ) {
    return this.parties.updateContact(id, contactId, dto, user);
  }

  @Delete(':id/contacts/:contactId')
  @HttpCode(204)
  removeContact(
    @Param('id', ParseIdPipe) id: number,
    @Param('contactId', ParseIdPipe) contactId: number,
    @CurrentUser() user: Principal,
  ) {
    return this.parties.removeContact(id, contactId, user);
  }
}
