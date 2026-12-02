import Form from 'next/form';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { inputClass } from '@/components/ui/form';
import { EmptyState } from '@/components/ui/states';
import { Table, Td, Th } from '@/components/ui/table';
import {
  PAGE_SIZE,
  PARTNER_ROLES,
  PARTNER_VIEWS,
  partnerLocation,
  partnerPageQuery,
  partnerRoleLabels,
  partnerRoles,
  type PartnerFilters,
  type PartnerPage,
  type PartnerView,
} from '@/lib/partners';
import { PartnerStateBadge } from './partner-state-badge';

const labelClass = 'text-xs font-medium text-slate-600';

function Filters({ filters }: { filters: PartnerFilters }) {
  return (
    <Form action="/agents" className="flex flex-wrap items-end gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <label htmlFor="partners-q" className={labelClass}>
          Search
        </label>
        <input
          id="partners-q"
          name="q"
          type="search"
          defaultValue={filters.q}
          maxLength={100}
          placeholder="Name, KRA PIN, email, phone, city or contact"
          className={`${inputClass} w-full`}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="partners-role" className={labelClass}>
          Type
        </label>
        <select id="partners-role" name="role" defaultValue={filters.role} className={inputClass}>
          <option value="">All types</option>
          {PARTNER_ROLES.map((role) => (
            <option key={role} value={role}>
              {partnerRoleLabels[role].label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="partners-view" className={labelClass}>
          Show
        </label>
        <select id="partners-view" name="view" defaultValue={filters.view} className={inputClass}>
          {(Object.keys(PARTNER_VIEWS) as PartnerView[]).map((view) => (
            <option key={view} value={view}>
              {PARTNER_VIEWS[view]}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" variant="secondary">
        Apply
      </Button>
    </Form>
  );
}

function Pagination({ filters, total }: { filters: PartnerFilters; total: number }) {
  const first = (filters.page - 1) * PAGE_SIZE + 1;
  const last = Math.min(filters.page * PAGE_SIZE, total);
  const hrefFor = (page: number) => `/agents${partnerPageQuery({ ...filters, page })}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm text-slate-600 sm:px-5">
      <p>{first > total ? `${total} in total` : `Showing ${first}–${last} of ${total}`}</p>
      <div className="flex gap-2">
        {filters.page > 1 && (
          <ButtonLink href={hrefFor(filters.page - 1)} variant="secondary" size="sm">
            Previous
          </ButtonLink>
        )}
        {last < total && (
          <ButtonLink href={hrefFor(filters.page + 1)} variant="secondary" size="sm">
            Next
          </ButtonLink>
        )}
      </div>
    </div>
  );
}

export function PartnerList({ page, filters }: { page: PartnerPage; filters: PartnerFilters }) {
  const filtered = Boolean(filters.q || filters.role || filters.view !== 'current');
  return (
    <Card>
      <Filters filters={filters} />
      {page.items.length === 0 ? (
        <EmptyState
          title={filtered ? 'No partners match these filters' : 'No agents or partners yet'}
          description={filtered ? 'Try a different search or filter.' : undefined}
        >
          {filters.page > 1 && (
            <ButtonLink href={`/agents${partnerPageQuery({ ...filters, page: 1 })}`} variant="secondary" size="sm">
              Back to the first page
            </ButtonLink>
          )}
        </EmptyState>
      ) : (
        <>
          <Table caption="Agents and partners">
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Type</Th>
                <Th>Location</Th>
                <Th>Primary contact</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((partner) => (
                <tr key={partner.id} className="hover:bg-slate-50">
                  <Td>
                    <Link
                      href={`/agents/${partner.id}`}
                      className="rounded font-medium text-blue-700 hover:text-blue-900 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                    >
                      {partner.name}
                    </Link>
                    {partner.roles.includes('customer') && <p className="text-xs text-slate-500">Also a customer</p>}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {partnerRoles(partner).map((role) => (
                        <Badge key={role} tone="info">
                          {partnerRoleLabels[role].label}
                        </Badge>
                      ))}
                    </div>
                  </Td>
                  <Td>{partnerLocation(partner) || <span className="text-slate-500">Not recorded</span>}</Td>
                  <Td>
                    {partner.primaryContact ? (
                      <>
                        <p>{partner.primaryContact.name}</p>
                        {partner.primaryContact.email && (
                          <p className="text-xs break-all text-slate-500">{partner.primaryContact.email}</p>
                        )}
                      </>
                    ) : (
                      <span className="text-slate-500">None</span>
                    )}
                  </Td>
                  <Td>
                    <PartnerStateBadge partner={partner} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination filters={filters} total={page.total} />
        </>
      )}
    </Card>
  );
}
