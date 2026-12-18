import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ReasonAction } from '@/components/finance/invoice-actions';
import { AllocateForm, PaymentActions } from '@/components/finance/payment-actions';
import { StatusBadge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DetailList } from '@/components/ui/detail-list';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState } from '@/components/ui/states';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import {
  formatCalendarDate,
  invoiceHref,
  invoiceLabel,
  paymentMethodLabels,
  paymentStatusMeta,
  PAYMENTS_MANAGE,
  type PaymentView,
} from '@/lib/finance';
import { formatDateTime, formatKesExact } from '@/lib/format';

export async function generateMetadata({ params }: PageProps<'/finance/payments/[id]'>): Promise<Metadata> {
  const { id } = await params;
  return { title: `Payment ${id}` };
}

const linkClass =
  'rounded font-medium text-blue-700 hover:text-blue-900 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600';

export default async function PaymentPage({ params }: PageProps<'/finance/payments/[id]'>) {
  const { id } = await params;
  if (!/^[1-9]\d{0,9}$/.test(id)) notFound();
  const returnTo = `/finance/payments/${id}`;
  const [result, user] = await Promise.all([serverGet<PaymentView>(`payments/${id}`, returnTo), getCurrentUser(returnTo)]);
  const back = { href: '/finance/payments', label: 'Payments' };
  if (!result.ok) {
    if (result.status === 404) notFound();
    return (
      <>
        <PageHeader title="Payment" back={back} />
        <Card>
          <ErrorState
            title={result.status === 403 ? 'You do not have access to payments' : 'This payment could not be loaded'}
            description={result.status === 403 ? 'Finance, management and administrators view payments.' : result.message}
          />
        </Card>
      </>
    );
  }
  const p = result.data;
  const canManage = user.ok && user.data.permissions.includes(PAYMENTS_MANAGE);
  const notCounted = !p.counts;

  return (
    <>
      <PageHeader
        title={p.reference}
        description={`${paymentMethodLabels[p.method]} from ${p.customer.name} · ${formatKesExact(p.amount)}`}
        back={back}
      >
        <StatusBadge meta={paymentStatusMeta[p.status]} />
        {p.reconciledAt && <StatusBadge meta={{ label: 'Reconciled', tone: 'success' }} />}
      </PageHeader>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
          {notCounted && (
            <div role="note" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
              {p.status === 'bounced'
                ? `This cheque bounced${p.bouncedAt ? ` on ${formatDateTime(p.bouncedAt)}` : ''}: ${p.bounceReason}. `
                : `This payment was cancelled${p.cancelledAt ? ` on ${formatDateTime(p.cancelledAt)}` : ''}: ${p.cancellationReason}. `}
              It no longer pays any invoice; the invoices below are owed again.
            </div>
          )}
          <Card>
            <CardHeader title="Allocations" description="Which invoices this payment pays." />
            <CardBody className="flex flex-col gap-4">
              {p.allocations.length === 0 ? (
                <p className="text-sm text-slate-600">Not allocated to any invoice yet.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-slate-100">
                  {p.allocations.map((a) => (
                    <li key={a.id} className="flex flex-col gap-2 py-2 first:pt-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <Link href={invoiceHref(a.invoice.id)} className={`${linkClass} font-mono`}>
                            {invoiceLabel(a.invoice)}
                          </Link>
                          <p className="text-xs text-slate-500">
                            {formatDateTime(a.allocatedAt)}
                            {a.allocatedBy ? ` · ${a.allocatedBy.name}` : ''}
                          </p>
                        </div>
                        <span className={`text-sm font-medium tabular-nums ${notCounted ? 'text-slate-400 line-through' : ''}`}>
                          {formatKesExact(a.amount)}
                        </span>
                      </div>
                      {canManage && !notCounted && (
                        <ReasonAction
                          id={`remove-${a.id}`}
                          buttonLabel="Take back"
                          confirmLabel="Take back this allocation"
                          prompt="Why? The amount becomes customer credit again."
                          path={`payments/${p.id}/allocations/${a.id}/remove`}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {canManage && !notCounted && Number(p.unallocated) > 0 && (
                <div className="flex flex-col gap-3 border-t border-slate-100 pt-4">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Allocate the remaining {formatKesExact(p.unallocated)}
                  </h3>
                  <AllocateForm payment={p} />
                </div>
              )}
            </CardBody>
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader title="Payment" />
            <CardBody className="flex flex-col gap-4">
              <DetailList
                columns={1}
                items={[
                  {
                    label: 'Customer',
                    value: (
                      <Link href={`/parties/${p.customer.id}`} className={linkClass}>
                        {p.customer.name}
                      </Link>
                    ),
                  },
                  { label: 'Amount', value: formatKesExact(p.amount) },
                  { label: 'Allocated', value: formatKesExact(p.allocated) },
                  { label: 'Not allocated (customer credit)', value: p.counts ? formatKesExact(p.unallocated) : '—' },
                  { label: 'Received', value: formatDateTime(p.receivedAt) },
                  ...(p.method === 'bank_transfer'
                    ? [{ label: 'Bank reference', value: <span className="font-mono">{p.externalReference}</span> }]
                    : [
                        { label: 'Cheque number', value: <span className="font-mono">{p.cheque?.number}</span> },
                        { label: 'Bank', value: p.cheque?.bank ?? '—' },
                        { label: 'Date on the cheque', value: p.cheque?.date ? formatCalendarDate(p.cheque.date) : 'Not recorded' },
                      ]),
                  ...(p.clearedAt ? [{ label: 'Cleared', value: formatDateTime(p.clearedAt) }] : []),
                  ...(p.reconciledAt
                    ? [
                        {
                          label: 'Reconciled',
                          value: `${formatDateTime(p.reconciledAt)}${p.reconciledBy ? ` by ${p.reconciledBy.name}` : ''}`,
                        },
                      ]
                    : []),
                  ...(p.notes ? [{ label: 'Notes', value: p.notes }] : []),
                  { label: 'Recorded', value: `${formatDateTime(p.createdAt)}${p.recordedBy ? ` by ${p.recordedBy.name}` : ''}` },
                ]}
              />
              {canManage && <PaymentActions payment={p} />}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
