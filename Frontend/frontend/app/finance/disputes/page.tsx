import type { Metadata } from 'next';
import Form from 'next/form';
import { DisputeList } from '@/components/finance/dispute-list';
import { FinanceNav, Pager } from '@/components/finance/finance-nav';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { inputClass } from '@/components/ui/form';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState } from '@/components/ui/states';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import {
  disputeApiQuery,
  disputePageQuery,
  DISPUTES_RESOLVE,
  PAGE_SIZE,
  parseDisputeFilters,
  PAYMENTS_VIEW,
  type DisputeView,
  type Page,
} from '@/lib/finance';

export const metadata: Metadata = { title: 'Disputes' };

export default async function DisputesPage({ searchParams }: PageProps<'/finance/disputes'>) {
  const filters = parseDisputeFilters(await searchParams);
  const returnTo = `/finance/disputes${disputePageQuery(filters)}`;
  const [user, page] = await Promise.all([
    getCurrentUser(returnTo),
    serverGet<Page<DisputeView>>(`disputes?${disputeApiQuery(filters)}`, returnTo),
  ]);
  const can = (code: string) => user.ok && user.data.permissions.includes(code);

  return (
    <>
      <PageHeader
        title="Disputes"
        description="Disagreements with customers and partners about invoices and shipments. Open ones need a resolution."
      />
      <FinanceNav current="/finance/disputes" show={{ '/finance/payments': can(PAYMENTS_VIEW) }} />
      {!page.ok ? (
        <Card>
          <ErrorState
            title={page.status === 403 ? 'You do not have access to disputes' : 'Disputes could not be loaded'}
            description={page.status === 403 ? 'Ask an administrator if you need access.' : page.message}
          />
        </Card>
      ) : (
        <Card>
          <Form action="/finance/disputes" className="flex flex-wrap items-end gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
            <div className="flex flex-col gap-1">
              <label htmlFor="disputes-status" className="text-xs font-medium text-slate-600">
                Status
              </label>
              <select id="disputes-status" name="status" defaultValue={filters.status || 'all'} className={inputClass}>
                <option value="open">Open</option>
                <option value="resolved">Resolved</option>
                <option value="all">All</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="disputes-subject" className="text-xs font-medium text-slate-600">
                On
              </label>
              <select id="disputes-subject" name="subject" defaultValue={filters.subject} className={inputClass}>
                <option value="">Invoices and shipments</option>
                <option value="invoice">Invoices</option>
                <option value="shipment">Shipments</option>
              </select>
            </div>
            <Button type="submit" variant="secondary">
              Apply
            </Button>
          </Form>
          <CardBody>
            <DisputeList
              disputes={page.data.items}
              canResolve={can(DISPUTES_RESOLVE)}
              showSubject
              empty={filters.status === 'open' ? 'No open disputes.' : 'No disputes match these filters.'}
            />
          </CardBody>
          {page.data.total > 0 && (
            <Pager
              page={filters.page}
              pageSize={PAGE_SIZE}
              total={page.data.total}
              hrefFor={(n) => `/finance/disputes${disputePageQuery({ ...filters, page: n })}`}
            />
          )}
        </Card>
      )}
    </>
  );
}
