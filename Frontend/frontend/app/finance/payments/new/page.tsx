import type { Metadata } from 'next';
import { PaymentForm } from '@/components/finance/payment-form';
import { Card, CardBody } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState } from '@/components/ui/states';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import { PAYMENTS_MANAGE, type Page } from '@/lib/finance';
import type { PartyRef } from '@/lib/live-quotations';

export const metadata: Metadata = { title: 'Record a payment' };

export default async function NewPaymentPage({ searchParams }: PageProps<'/finance/payments/new'>) {
  const params = await searchParams;
  const returnTo = '/finance/payments/new';
  const [user, customers] = await Promise.all([
    getCurrentUser(returnTo),
    serverGet<Page<PartyRef>>('parties?role=customer&archived=exclude&limit=200', returnTo),
  ]);
  const back = { href: '/finance/payments', label: 'Payments' };
  if (!(user.ok && user.data.permissions.includes(PAYMENTS_MANAGE)) || !customers.ok) {
    return (
      <>
        <PageHeader title="Record a payment" back={back} />
        <Card>
          <ErrorState
            title={customers.ok ? 'You cannot record payments' : 'Customers could not be loaded'}
            description={customers.ok ? 'Finance and administrators record payments.' : customers.message}
          />
        </Card>
      </>
    );
  }
  const wanted = Number(typeof params.customerId === 'string' ? params.customerId : '');
  const initialCustomerId = customers.data.items.some((c) => c.id === wanted) ? wanted : undefined;
  return (
    <>
      <PageHeader
        title="Record a payment"
        description="A cheque or bank transfer received from a customer. It gets a receipt number when saved."
        back={back}
      />
      <Card>
        <CardBody>
          <PaymentForm customers={customers.data.items} initialCustomerId={initialCustomerId} />
        </CardBody>
      </Card>
    </>
  );
}
