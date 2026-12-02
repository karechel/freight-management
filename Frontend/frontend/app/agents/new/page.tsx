import type { Metadata } from 'next';
import { PartnerForm } from '@/components/partners/partner-form';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState } from '@/components/ui/states';
import { getCurrentUser } from '@/lib/api/server';
import { PARTNERS_MANAGE } from '@/lib/partners';

export const metadata: Metadata = { title: 'New partner' };

export default async function NewPartnerPage() {
  const user = await getCurrentUser('/agents/new');
  const back = { href: '/agents', label: 'Agents & partners' };
  if (!user.ok || !user.data.permissions.includes(PARTNERS_MANAGE)) {
    return (
      <>
        <PageHeader title="New partner" back={back} />
        <Card>
          <ErrorState
            title={user.ok ? 'You cannot create partners' : 'This page could not be loaded'}
            description={
              user.ok ? 'Operations staff and administrators add agents, suppliers, carriers and transporters.' : user.message
            }
          />
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader title="New partner" description="An agent, supplier, carrier or transporter." back={back} />
      <PartnerForm />
    </>
  );
}
