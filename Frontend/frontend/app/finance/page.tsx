import type { Metadata } from 'next';
import Form from 'next/form';
import Link from 'next/link';
import { CountTile, FinanceNav, Pager } from '@/components/finance/finance-nav';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { inputClass } from '@/components/ui/form';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ErrorState, PendingNotice } from '@/components/ui/states';
import { Table, Td, Th } from '@/components/ui/table';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import {
  formatCalendarDate,
  INVOICE_STATE_FILTERS,
  invoiceApiQuery,
  invoiceHref,
  invoiceLabel,
  invoicePageQuery,
  invoiceStateMeta,
  PAGE_SIZE,
  parseInvoiceFilters,
  PAYMENTS_MANAGE,
  PAYMENTS_VIEW,
  type InvoiceStateFilter,
  type InvoiceSummary,
  type Page,
} from '@/lib/finance';
import { formatKesExact } from '@/lib/format';

export const metadata: Metadata = { title: 'Invoices & payments' };

const linkClass =
  'rounded font-medium text-blue-700 hover:text-blue-900 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600';

export default async function FinancePage({ searchParams }: PageProps<'/finance'>) {
  const filters = parseInvoiceFilters(await searchParams);
  const returnTo = `/finance${invoicePageQuery(filters)}`;
  const user = await getCurrentUser(returnTo);
  const can = (code: string) => user.ok && user.data.permissions.includes(code);
  const count = (path: string) =>
    serverGet<Page<unknown>>(path, returnTo).then((r) => (r.ok ? r.data.total : null));
  const [page, outstanding, overdue, unallocated, disputes] = await Promise.all([
    serverGet<Page<InvoiceSummary>>(`invoices?${invoiceApiQuery(filters)}`, returnTo),
    count('invoices?state=outstanding&limit=1'),
    count('invoices?state=overdue&limit=1'),
    can(PAYMENTS_VIEW) ? count('payments?unallocated=yes&limit=1') : Promise.resolve(null),
    count('disputes?status=open&limit=1'),
  ]);

  if (!page.ok) {
    return (
      <>
        <PageHeader title="Invoices & payments" />
        <Card>
          <ErrorState
            title={page.status === 403 ? 'You do not have access to invoices' : 'Invoices could not be loaded'}
            description={
              page.status === 403 ? 'Finance, operations, management and administrators view invoices.' : page.message
            }
          />
        </Card>
      </>
    );
  }
  const filtered = Boolean(filters.q || filters.state);

  return (
    <>
      <PageHeader title="Invoices & payments" description="Customer invoices, credit notes, payments received and disputes.">
        {can(PAYMENTS_MANAGE) && <ButtonLink href="/finance/payments/new">Record a payment</ButtonLink>}
      </PageHeader>
      <FinanceNav current="/finance" show={{ '/finance/payments': can(PAYMENTS_VIEW) }} />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <CountTile label="Outstanding invoices" value={outstanding} detail="Unpaid, part paid or overdue" href="/finance?state=outstanding" />
        <CountTile label="Overdue" value={overdue} detail="Past their due date with money owed" href="/finance?state=overdue" />
        {can(PAYMENTS_VIEW) && (
          <CountTile
            label="Payments to allocate"
            value={unallocated}
            detail="Money received but not matched to invoices"
            href="/finance/payments?show=unallocated"
          />
        )}
        <CountTile label="Open disputes" value={disputes} detail="Block archiving the customer or partner" href="/finance/disputes" />
      </div>

      <Card>
        <Form action="/finance" className="flex flex-wrap items-end gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <label htmlFor="invoices-q" className="text-xs font-medium text-slate-600">
              Search
            </label>
            <input
              id="invoices-q"
              name="q"
              type="search"
              defaultValue={filters.q}
              maxLength={100}
              placeholder="Invoice number, shipment or customer"
              className={`${inputClass} w-full`}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="invoices-state" className="text-xs font-medium text-slate-600">
              Show
            </label>
            <select id="invoices-state" name="state" defaultValue={filters.state} className={inputClass}>
              {(Object.keys(INVOICE_STATE_FILTERS) as InvoiceStateFilter[]).map((state) => (
                <option key={state} value={state}>
                  {INVOICE_STATE_FILTERS[state]}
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
            title={filtered ? 'No invoices match these filters' : 'No invoices yet'}
            description={filtered ? 'Try a different search or filter.' : 'Create a draft invoice from a shipment page.'}
          />
        ) : (
          <>
            <Table caption="Invoices">
              <thead>
                <tr>
                  <Th>Invoice</Th>
                  <Th>Customer</Th>
                  <Th className="text-right">Total</Th>
                  <Th className="text-right">Balance</Th>
                  <Th>Status</Th>
                  <Th>Due</Th>
                </tr>
              </thead>
              <tbody>
                {page.data.items.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50">
                    <Td>
                      <Link href={invoiceHref(inv.id)} className={`${linkClass} font-mono text-[13px]`}>
                        {invoiceLabel(inv)}
                      </Link>
                      <p>
                        <Link href={`/shipments/${encodeURIComponent(inv.shipment.reference)}`} className="rounded font-mono text-xs text-slate-600 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600">
                          {inv.shipment.reference}
                        </Link>
                      </p>
                    </Td>
                    <Td className="font-medium text-slate-900">{inv.customer.name}</Td>
                    <Td className="text-right tabular-nums">{formatKesExact(inv.total)}</Td>
                    <Td className="text-right tabular-nums">{inv.status === 'issued' ? formatKesExact(inv.balance) : '—'}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge meta={invoiceStateMeta[inv.state]} />
                        {inv.openDisputes > 0 && <Badge tone="warning">Disputed</Badge>}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap">{inv.dueDate ? formatCalendarDate(inv.dueDate) : '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pager
              page={filters.page}
              pageSize={PAGE_SIZE}
              total={page.data.total}
              hrefFor={(p) => `/finance${invoicePageQuery({ ...filters, page: p })}`}
            />
          </>
        )}
      </Card>
      <div className="mt-6">
        <PendingNotice title="Not connected yet">
          Invoices are not sent to KRA eTIMS, and payments are recorded by hand: there is no bank feed. Cheques and bank
          transfers only. Supplier expenses stay on the demo Expenses page until the next phase.
        </PendingNotice>
      </div>
    </>
  );
}
