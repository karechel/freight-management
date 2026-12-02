import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PartnerForm } from '@/components/partners/partner-form';
import { ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState } from '@/components/ui/states';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import { isLiveCustomerId, PARTIES_MANAGE } from '@/lib/customers';
import { isPartner, PARTNERS_MANAGE, type PartnerDetail } from '@/lib/partners';

export const metadata: Metadata = { title: 'Edit partner' };

export default async function EditPartnerPage({ params }: PageProps<'/agents/[id]/edit'>) {
  const { id } = await params;
  if (!isLiveCustomerId(id)) notFound();
  const returnTo = `/agents/${id}/edit`;
  const [partner, user] = await Promise.all([serverGet<PartnerDetail>(`parties/${id}`, returnTo), getCurrentUser(returnTo)]);
  if (!partner.ok && partner.status === 404) notFound();
  if (partner.ok && !isPartner(partner.data)) notFound();

  const back = { href: `/agents/${id}`, label: partner.ok ? partner.data.name : 'Partner' };
  const permissions = user.ok ? user.data.permissions : [];
  // A record that is also a customer needs both permissions (the backend checks the same).
  const allowed =
    permissions.includes(PARTNERS_MANAGE) &&
    (!partner.ok || !partner.data.roles.includes('customer') || permissions.includes(PARTIES_MANAGE));

  let problem: { title: string; description?: string } | undefined;
  if (!partner.ok) problem = { title: 'This partner could not be loaded', description: partner.message };
  else if (!allowed) problem = { title: 'You cannot edit this partner' };
  else if (partner.data.archivedAt) {
    problem = { title: 'This partner is archived', description: 'An administrator must restore it before it can change.' };
  }

  if (problem || !partner.ok) {
    return (
      <>
        <PageHeader title="Edit partner" back={back} />
        <Card>
          <ErrorState title={problem?.title ?? 'This partner could not be loaded'} description={problem?.description}>
            <ButtonLink href={back.href} variant="secondary" size="sm">
              Back to the partner
            </ButtonLink>
          </ErrorState>
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader title={`Edit ${partner.data.name}`} back={back} />
      <PartnerForm partner={partner.data} />
    </>
  );
}
