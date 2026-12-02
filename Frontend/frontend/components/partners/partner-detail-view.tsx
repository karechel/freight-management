import Link from 'next/link';
import { CustomerContacts } from '@/components/customers/customer-contacts';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DetailList } from '@/components/ui/detail-list';
import { PageHeader } from '@/components/ui/page-header';
import { PendingNotice } from '@/components/ui/states';
import { formatDate } from '@/lib/format';
import { partnerLocation, partnerRoleLabels, partnerRoles, partnerState, type PartnerDetail } from '@/lib/partners';
import { PartnerActions } from './partner-actions';
import { PartnerStateBadge } from './partner-state-badge';

const notRecorded = <span className="text-slate-500">Not recorded</span>;

export function PartnerDetailView({
  partner,
  canManage,
  canRestore,
}: {
  partner: PartnerDetail;
  canManage: boolean;
  canRestore: boolean;
}) {
  const state = partnerState(partner);
  const isCustomer = partner.roles.includes('customer');
  return (
    <>
      <PageHeader
        title={partner.name}
        description={partnerLocation(partner) || undefined}
        back={{ href: '/agents', label: 'Agents & partners' }}
      >
        <PartnerStateBadge partner={partner} />
        {state !== 'archived' && canManage && (
          <ButtonLink href={`/agents/${partner.id}/edit`} variant="secondary" size="sm">
            Edit
          </ButtonLink>
        )}
      </PageHeader>

      <div className="flex flex-col gap-6">
        {/* Below the header, so confirmations and refusals get the full width. */}
        <PartnerActions
          id={partner.id}
          name={partner.name}
          state={state}
          canManage={canManage}
          canRestore={canRestore}
        />
        {state === 'archived' && (
          <PendingNotice title={`Archived on ${formatDate(partner.archivedAt!)}`}>
            This partner is hidden from everyday lists, cannot be changed and cannot be chosen for new work. Its past jobs
            keep it. Only an administrator can restore it.
          </PendingNotice>
        )}
        {state === 'deactivated' && (
          <PendingNotice title={`Deactivated on ${formatDate(partner.deactivatedAt!)}`}>
            Existing quotations, bookings and shipments keep this partner and carry on as normal, but it cannot be chosen
            for new work. Reactivate it to use it again.
          </PendingNotice>
        )}

        <Card>
          <CardHeader title="Company" />
          <CardBody>
            <DetailList
              columns={3}
              items={[
                {
                  label: 'Type',
                  value: (
                    <span className="flex flex-wrap gap-1">
                      {partnerRoles(partner).map((role) => (
                        <Badge key={role} tone="info">
                          {partnerRoleLabels[role].label}
                        </Badge>
                      ))}
                      {isCustomer && (
                        <Link
                          href={`/parties/${partner.id}`}
                          className="rounded text-xs text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                        >
                          Also a customer
                        </Link>
                      )}
                    </span>
                  ),
                },
                { label: 'Registered legal name', value: partner.legalName ?? notRecorded },
                { label: 'KRA PIN', value: partner.kraPin ?? notRecorded },
                { label: 'Email', value: partner.email ?? notRecorded },
                { label: 'Phone', value: partner.phone ?? notRecorded },
                { label: 'Address', value: partner.address ?? notRecorded },
                { label: 'Location', value: partnerLocation(partner) || notRecorded },
                {
                  label: 'Notes',
                  value: partner.notes ? <span className="whitespace-pre-line">{partner.notes}</span> : notRecorded,
                },
              ]}
            />
          </CardBody>
        </Card>

        <CustomerContacts partyId={partner.id} contacts={partner.contacts} canManage={canManage && state !== 'archived'} />
      </div>
    </>
  );
}
