// Server-only: the choices offered by the live shipment forms and the shipment page.

import type { ShipmentFormChoices } from '@/components/shipments/live-shipment-form';
import type { ListPage, PartyRef } from '@/lib/live-quotations';
import type { PersonRef } from '@/lib/live-shipments';
import { serverGet, type ServerResult } from './server';

const LIMIT = 200;
const pick = ({ id, name }: PartyRef) => ({ id, name });

/**
 * Adds a record's current partner to a list of choices when it is missing, so editing or
 * continuing existing work never silently drops a deactivated carrier or agent (Phase 4A).
 */
export function withChoice(
  list: PartyRef[],
  current: PartyRef | null | undefined,
  /** Forms that match choices by name (the quotation form) need the plain name. */
  markInactive = true,
): PartyRef[] {
  if (!current || list.some((item) => item.id === current.id)) return list;
  return [...list, { id: current.id, name: markInactive ? `${current.name} (inactive)` : current.name }];
}

/** Active staff for assignment and follow-up. */
export async function getShipmentStaff(returnTo: string): Promise<PersonRef[]> {
  const staff = await serverGet<PersonRef[]>('shipments/options/staff', returnTo);
  return staff.ok ? staff.data : [];
}

/**
 * Standalone jobs are new work, so on-hold and closed customers are left out (archived customers
 * are not listed by the API at all); the backend refuses them too. Deactivated carriers and agents
 * are left out as well (Phase 4A); `keep` adds the record's current ones back.
 */
export async function getShipmentFormChoices(
  returnTo: string,
  keep: { carrier?: PartyRef | null; agent?: PartyRef | null } = {},
): Promise<ServerResult<ShipmentFormChoices>> {
  const [customers, carriers, agents, staff] = await Promise.all([
    serverGet<ListPage<PartyRef & { accountStatus?: string }>>(`parties?role=customer&limit=${LIMIT}`, returnTo),
    serverGet<ListPage<PartyRef>>(`parties?role=carrier&deactivated=exclude&limit=${LIMIT}`, returnTo),
    serverGet<ListPage<PartyRef>>(`parties?role=agent&deactivated=exclude&limit=${LIMIT}`, returnTo),
    getShipmentStaff(returnTo),
  ]);
  if (!customers.ok) return customers;
  if (!carriers.ok) return carriers;
  if (!agents.ok) return agents;
  return {
    ok: true,
    data: {
      customers: customers.data.items.filter((c) => c.accountStatus === 'active').map(pick),
      carriers: withChoice(carriers.data.items.map(pick), keep.carrier),
      agents: withChoice(agents.data.items.map(pick), keep.agent),
      staff,
    },
  };
}
