import type { Metadata } from 'next';
import Form from 'next/form';
import Link from 'next/link';
import { FinanceNav, Pager } from '@/components/finance/finance-nav';
import { StatusBadge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { inputClass } from '@/components/ui/form';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, Td, Th } from '@/components/ui/table';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import {
  PAGE_SIZE,
  PAYMENT_FILTERS,
  paymentApiQuery,
  paymentHref,
  paymentMethodLabels,
  paymentPageQuery,
  paymentStatusMeta,
  PAYMENTS_MANAGE,
  parsePaymentFilters,
  type Page,
  type PaymentFilter,
  type PaymentView,
} from '@/lib/finance';
import { formatDateTime, formatKesExact } from '@/lib/format';

export const metadata: Metadata = { title: 'Payments' };

export default async function PaymentsPage({ searchParams }: PageProps<'/finance/payments'>) {
  const filters = parsePaymentFilters(await searchParams);
  const returnTo = `/finance/payments${paymentPageQuery(filters)}`;
  const [user, page] = await Promise.all([
    getCurrentUser(returnTo),
    serverGet<Page<PaymentView>>(`payments?${paymentApiQuery(filters)}`, returnTo),
  ]);
  const canManage = user.ok && user.data.permissions.includes(PAYMENTS_MANAGE);
  const filtered = Boolean(filters.q || filters.show);

  return (
    <>
      <PageHeader title="Payments" description="Cheques and bank transfers received from customers, and how they are allocated.">
        {canManage && <ButtonLink href="/finance/payments/new">Record a payment</ButtonLink>}
      </PageHeader>
      <FinanceNav current="/finance/payments" show={{}} />
      {!page.ok ? (
        <Card>
          <ErrorState
            title={page.status === 403 ? 'You do not have access to payments' : 'Payments could not be loaded'}
            description={page.status === 403 ? 'Finance, management and administrators view payments.' : page.message}
          />
        </Card>
      ) : (
        <Card>
          <Form action="/finance/payments" className="flex flex-wrap items-end gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
            <div className="flex min-w-48 flex-1 flex-col gap-1">
              <label htmlFor="payments-q" className="text-xs font-medium text-slate-600">
                Search
              </label>
              <input
                id="payments-q"
                name="q"
                type="search"
                defaultValue={filters.q}
                maxLength={100}
                placeholder="Receipt, bank reference, cheque number or customer"
                className={`${inputClass} w-full`}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="payments-show" className="text-xs font-medium text-slate-600">
                Show
              </label>
              <select id="payments-show" name="show" defaultValue={filters.show} className={inputClass}>
                {(Object.keys(PAYMENT_FILTERS) as PaymentFilter[]).map((key) => (
                  <option key={key} value={key}>
                    {PAYMENT_FILTERS[key]}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" variant="secondary">
              Apply
            </Button>
          </Form>
          {page.data.items.length === 0 ? (
            <EmptyState
              title={filtered ? 'No payments match these filters' : 'No payments recorded yet'}
              description={filtered ? 'Try a different search or filter.' : undefined}
            />
          ) : (
            <>
              <Table caption="Payments">
                <thead>
                  <tr>
                    <Th>Receipt</Th>
                    <Th>Customer</Th>
                    <Th>Method</Th>
                    <Th className="text-right">Amount</Th>
                    <Th className="text-right">Not allocated</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {page.data.items.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <Td>
                        <Link
                          href={paymentHref(p.id)}
                          className="rounded font-mono text-[13px] font-medium text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                        >
                          {p.reference}
                        </Link>
                        <p className="text-xs text-slate-500">{formatDateTime(p.receivedAt)}</p>
                      </Td>
                      <Td className="font-medium text-slate-900">{p.customer.name}</Td>
                      <Td>
                        {paymentMethodLabels[p.method]}
                        <p className="text-xs text-slate-500">
                          {p.method === 'cheque' ? `No. ${p.cheque?.number ?? ''}` : p.externalReference}
                        </p>
                      </Td>
                      <Td className="text-right tabular-nums">{formatKesExact(p.amount)}</Td>
                      <Td className="text-right tabular-nums">{p.counts ? formatKesExact(p.unallocated) : '—'}</Td>
                      <Td>
                        <div className="flex flex-wrap gap-1">
                          <StatusBadge meta={paymentStatusMeta[p.status]} />
                          {p.reconciledAt && <StatusBadge meta={{ label: 'Reconciled', tone: 'success' }} />}
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager
                page={filters.page}
                pageSize={PAGE_SIZE}
                total={page.data.total}
                hrefFor={(n) => `/finance/payments${paymentPageQuery({ ...filters, page: n })}`}
              />
            </>
          )}
        </Card>
      )}
    </>
  );
}
