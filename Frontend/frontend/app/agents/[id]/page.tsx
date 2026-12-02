import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { PartnerDetailView } from '@/components/partners/partner-detail-view';
import { PartyDetailView } from '@/components/parties/party-detail-view';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState } from '@/components/ui/states';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import { isLiveCustomerId } from '@/lib/customers';
import { DEMO_REFERENCE_DATE, getInvoices, getParty, getPayments } from '@/lib/data';
import { isPartner, PARTNERS_MANAGE, PARTNERS_RESTORE, type PartnerDetail } from '@/lib/partners';

// Agents, suppliers, carriers and transporters. Numeric ids are live records (Phase 4A); other
// ids, such as "a-001", are the demo records that demo pages still link to.

export async function generateMetadata({ params }: PageProps<'/agents/[id]'>): Promise<Metadata> {
  const { id } = await params;
  if (isLiveCustomerId(id)) {
    const partner = await serverGet<PartnerDetail>(`parties/${id}`, `/agents/${id}`);
    return { title: partner.ok ? partner.data.name : 'Partner' };
  }
  const party = await getParty(id);
  return { title: party.data && party.data.type !== 'customer' ? party.data.name : 'Partner not found' };
}

async function LivePartnerPage({ id }: { id: string }) {
  const returnTo = `/agents/${id}`;
  const [partner, user] = await Promise.all([serverGet<PartnerDetail>(`parties/${id}`, returnTo), getCurrentUser(returnTo)]);
  if (!partner.ok) {
    if (partner.status === 404) notFound();
    return (
      <>
        <PageHeader title="Partner" back={{ href: '/agents', label: 'Agents & partners' }} />
        <Card>
          <ErrorState
            title={partner.status === 403 ? 'You do not have access to partners' : 'This partner could not be loaded'}
            description={partner.status === 403 ? 'Ask an administrator if you need access.' : partner.message}
          />
        </Card>
      </>
    );
  }
  // A customer-only record belongs on the Customers pages.
  if (!isPartner(partner.data)) redirect(`/parties/${id}`);
  const permissions = user.ok ? user.data.permissions : [];
  return (
    <PartnerDetailView
      partner={partner.data}
      canManage={permissions.includes(PARTNERS_MANAGE)}
      canRestore={permissions.includes(PARTNERS_RESTORE)}
    />
  );
}

export default async function AgentPage({ params }: PageProps<'/agents/[id]'>) {
  const { id } = await params;
  if (isLiveCustomerId(id)) return <LivePartnerPage id={id} />;

  const party = await getParty(id);
  if (!party.data || party.data.type === 'customer') notFound();
  const [invoices, payments] = await Promise.all([getInvoices(), getPayments()]);
  return (
    <PartyDetailView
      party={party.data}
      invoices={invoices.data}
      payments={payments.data}
      referenceDate={DEMO_REFERENCE_DATE}
      source={party.source}
    />
  );
}
