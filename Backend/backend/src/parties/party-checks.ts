import { ConflictException } from '@nestjs/common';
import { validationFailed } from '../common/validation-exception.js';
import { db } from '../prisma/db.js';
import type { Tx } from '../prisma/prisma.service.js';
import type { PartyRole } from './parties.dto.js';
import {
  NEW_WORK_BLOCK_MESSAGES,
  newWorkBlock,
  partnerBlock,
  type NewWorkBlock,
  type PartnerRole,
} from './party-rules.js';

/**
 * Loads a party that must hold `role`, for linking to new work (quotations, bookings, later
 * shipments). A missing party or a party without the role is a field error on `field`.
 */
export async function requirePartyWithRole(
  tx: Tx,
  id: number,
  role: PartyRole,
  field: string,
) {
  const party = await tx.orm.public.Party.first({ id });
  const holds =
    party !== null &&
    (await tx.orm.public.PartyRole.where({ partyId: id, role }).first()) !==
      null;
  if (!party || !holds) {
    throw validationFailed([
      { field, messages: [`Select an existing ${role}.`] },
    ]);
  }
  return party;
}

const PARTNER_LABEL: Record<PartnerRole, string> = {
  agent: 'agent',
  supplier: 'supplier',
  carrier: 'carrier',
  transporter: 'transporter',
};

/**
 * Loads an agent, supplier, carrier or transporter being chosen for new work. Archived and
 * deactivated partners are refused (Phase 4A, repository owner, 2026-12-01). The row is locked
 * (FOR KEY SHARE) until the caller's transaction ends, so a concurrent archive, which locks it FOR
 * UPDATE, either waits for this work and then sees it, or finishes first and is seen here.
 * FOR KEY SHARE does not block ordinary edits of the partner's details.
 * Callers check only partners newly chosen: links kept from existing work are never re-checked.
 */
export async function requireSelectablePartner(
  tx: Tx,
  id: number,
  role: PartnerRole,
  field: string,
) {
  await tx.query(
    db.raw.sql`SELECT id FROM "Party" WHERE id = ${id}::int FOR KEY SHARE`
      .returnsRow({ id: 'pg/int4@1' })
      .build(),
  );
  const party = await requirePartyWithRole(tx, id, role, field);
  const block = partnerBlock(party);
  if (block !== null) {
    const label = PARTNER_LABEL[role];
    const message =
      block === 'archived'
        ? `${party.name} is archived, so it cannot be chosen for new work. Choose another ${label}, or ask an administrator to restore it.`
        : `${party.name} is deactivated, so it cannot be chosen for new work. Choose another ${label}, or reactivate it first.`;
    throw new ConflictException({
      message,
      details: [
        {
          field,
          messages: [
            block === 'archived'
              ? `This ${label} is archived.`
              : `This ${label} is deactivated.`,
          ],
        },
      ],
    });
  }
  return party;
}

const BLOCK_FIELD_MESSAGES: Record<NewWorkBlock, string> = {
  archived: 'This customer is archived.',
  on_hold: 'This customer is on hold.',
  closed: "This customer's account is closed.",
};

/**
 * Archived customers (Phase 1) and on-hold or closed customers (repository owner, 2026-11-26)
 * cannot receive new quotations or bookings. The refusal explains the status and what must change.
 */
export async function requireActiveCustomer(
  tx: Tx,
  id: number,
  field = 'customerId',
) {
  const customer = await requirePartyWithRole(tx, id, 'customer', field);
  const block = newWorkBlock(customer);
  if (block !== null) {
    throw new ConflictException({
      message: NEW_WORK_BLOCK_MESSAGES[block],
      details: [{ field, messages: [BLOCK_FIELD_MESSAGES[block]] }],
    });
  }
  return customer;
}
