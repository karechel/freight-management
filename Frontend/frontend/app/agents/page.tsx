import type { Metadata } from 'next';
import { PartnerList } from '@/components/partners/partner-list';
import { ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState, PendingNotice } from '@/components/ui/states';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import {
  parsePartnerFilters,
  partnerApiQuery,
  partnerPageQuery,
  PARTNERS_MANAGE,
  type PartnerPage,
} from '@/lib/partners';

export const metadata: Metadata = { title: 'Agents & partners' };

export default async function AgentsPage({ searchParams }: PageProps<'/agents'>) {
  const filters = parsePartnerFilters(await searchParams);
  const returnTo = `/agents${partnerPageQuery(filters)}`;
  const [user, page] = await Promise.all([
    getCurrentUser(returnTo),
    serverGet<PartnerPage>(`parties?${partnerApiQuery(filters)}`, returnTo),
  ]);
  const canManage = user.ok && user.data.permissions.includes(PARTNERS_MANAGE);

  return (
    <>
      <PageHeader
        title="Agents & partners"
        description="Freight agents, suppliers, carriers and transporters we work with."
      >
        {canManage && <ButtonLink href="/agents/new">New partner</ButtonLink>}
      </PageHeader>
      {page.ok ? (
        <PartnerList page={page.data} filters={filters} />
      ) : (
        <Card>
          <ErrorState
            title={page.status === 403 ? 'You do not have access to partners' : 'Partners could not be loaded'}
            description={page.status === 403 ? 'Ask an administrator if you need access.' : page.message}
          />
        </Card>
      )}
      <div className="mt-6">
        <PendingNotice title="Deactivated and archived partners">
          A deactivated partner stays on its existing jobs but cannot be chosen for new quotations, bookings or
          shipments. Archiving hides it from everyday lists and needs all its work and payments settled first. The agent
          portal is planned; agents cannot sign in yet.
        </PendingNotice>
      </div>
    </>
  );
}
