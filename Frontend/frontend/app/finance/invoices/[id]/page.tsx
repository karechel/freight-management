import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DisputeList } from '@/components/finance/dispute-list';
import { CreditNoteForm, DraftEditor, IssuePanel, OpenDisputeForm, ReasonAction } from '@/components/finance/invoice-actions';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DetailList } from '@/components/ui/detail-list';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState, PendingNotice } from '@/components/ui/states';
import { Table, Td, Th } from '@/components/ui/table';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import {
  DISPUTES_INVOICE_OPEN,
  DISPUTES_RESOLVE,
  formatCalendarDate,
  INVOICES_MANAGE,
  invoiceHref,
  invoiceLabel,
  invoiceStateMeta,
  paymentHref,
  paymentMethodLabels,
  paymentStatusMeta,
  trimDecimal,
  type InvoiceDetail,
} from '@/lib/finance';
import { formatDateTime, formatKesExact } from '@/lib/format';
import { CREDIT_OVERRIDE } from '@/lib/live-quotations';

export async function generateMetadata({ params }: PageProps<'/finance/invoices/[id]'>): Promise<Metadata> {
  const { id } = await params;
  return { title: `Invoice ${id}` };
}

const linkClass =
  'rounded font-medium text-blue-700 hover:text-blue-900 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600';

function Figures({ invoice }: { invoice: InvoiceDetail }) {
  const rows: [string, string, boolean?][] = [
    ['Subtotal', invoice.subtotal],
    ['VAT', invoice.tax],
    ['Total', invoice.total, true],
    ...(invoice.status === 'issued'
      ? ([
          ['Credited', invoice.credited],
          ['Paid', invoice.paid],
          ['Balance owed', invoice.balance, true],
        ] as [string, string, boolean][])
      : []),
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([label, value, strong]) => (
        <div key={label} className="contents">
          <dt className={strong ? 'font-semibold text-slate-900' : 'text-slate-600'}>{label}</dt>
          <dd className={`text-right tabular-nums ${strong ? 'font-semibold text-slate-900' : 'text-slate-800'}`}>
            {formatKesExact(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function LinesTable({ invoice }: { invoice: InvoiceDetail }) {
  return (
    <Table caption="Invoice lines">
      <thead>
        <tr>
          <Th>Description</Th>
          <Th className="text-right">Quantity</Th>
          <Th className="text-right">Unit price</Th>
          <Th className="text-right">VAT</Th>
          <Th className="text-right">Amount</Th>
        </tr>
      </thead>
      <tbody>
        {invoice.lines.map((line) => (
          <tr key={line.id}>
            <Td>
              {line.description}
              {line.isDisbursement && (
                <Badge tone="neutral" className="ml-2">
                  Disbursement
                </Badge>
              )}
            </Td>
            <Td className="text-right tabular-nums">{trimDecimal(line.quantity)}</Td>
            <Td className="text-right tabular-nums">{formatKesExact(line.unitPrice)}</Td>
            <Td className="text-right tabular-nums">
              {trimDecimal(line.taxRate)}% · {formatKesExact(line.amounts.tax)}
            </Td>
            <Td className="text-right font-medium tabular-nums">{formatKesExact(line.amounts.total)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export default async function InvoicePage({ params }: PageProps<'/finance/invoices/[id]'>) {
  const { id } = await params;
  if (!/^[1-9]\d{0,9}$/.test(id)) notFound();
  const returnTo = `/finance/invoices/${id}`;
  const [result, user] = await Promise.all([serverGet<InvoiceDetail>(`invoices/${id}`, returnTo), getCurrentUser(returnTo)]);
  if (!result.ok) {
    if (result.status === 404) notFound();
    return (
      <>
        <PageHeader title="Invoice" back={{ href: '/finance', label: 'Invoices and payments' }} />
        <Card>
          <ErrorState
            title={result.status === 403 ? 'You do not have access to invoices' : 'This invoice could not be loaded'}
            description={result.status === 403 ? 'Finance, operations, management and administrators view invoices.' : result.message}
          />
        </Card>
      </>
    );
  }
  const invoice = result.data;
  const can = (code: string) => user.ok && user.data.permissions.includes(code);
  const canManage = can(INVOICES_MANAGE);
  const draft = invoice.status === 'draft';
  const issued = invoice.status === 'issued';

  return (
    <>
      <PageHeader
        title={invoiceLabel(invoice)}
        description={`${invoice.customer.name} · ${invoice.shipment.reference}${invoice.supplementary ? ' · supplementary invoice' : ''}`}
        back={{ href: '/finance', label: 'Invoices and payments' }}
      >
        <StatusBadge meta={invoiceStateMeta[invoice.state]} />
        {invoice.openDisputes > 0 && <Badge tone="warning">Disputed</Badge>}
      </PageHeader>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
          {draft && invoice.booking && invoice.booking.shipmentCount > 1 && invoice.booking.quotation && invoice.lines.length > 0 && (
            <div role="note" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              The lines were copied from quotation {invoice.booking.quotation.reference}, which covers{' '}
              {invoice.booking.shipmentCount} shipments of booking {invoice.booking.reference}. Check that this invoice bills
              only this shipment&apos;s share.
            </div>
          )}
          {invoice.state === 'cancelled' && (
            <div role="note" className="rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-700">
              This draft was cancelled{invoice.cancelledAt ? ` on ${formatDateTime(invoice.cancelledAt)}` : ''}:{' '}
              {invoice.cancellationReason}
            </div>
          )}
          <Card>
            <CardHeader
              title={draft && canManage ? 'Lines (draft)' : 'Lines'}
              description={
                draft
                  ? invoice.booking?.quotation && !invoice.supplementary
                    ? `Prefilled from quotation ${invoice.booking.quotation.reference}. Change anything before issuing.`
                    : 'Add the charges to bill. Totals are calculated when you save.'
                  : undefined
              }
            />
            {draft && canManage ? (
              <CardBody>
                <DraftEditor invoice={invoice} />
              </CardBody>
            ) : invoice.lines.length === 0 ? (
              <CardBody>
                <p className="text-sm text-slate-600">No lines.</p>
              </CardBody>
            ) : (
              <LinesTable invoice={invoice} />
            )}
          </Card>

          {issued && (
            <Card>
              <CardHeader title="Credit notes" description="Corrections to this invoice. Each has its own number." />
              <CardBody className="flex flex-col gap-4">
                {invoice.creditNotes.length === 0 ? (
                  <p className="text-sm text-slate-600">No credit notes.</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-slate-100">
                    {invoice.creditNotes.map((note) => (
                      <li key={note.id} className="flex flex-wrap items-start justify-between gap-2 py-2 first:pt-0">
                        <div>
                          <p className="font-mono text-sm font-medium text-slate-900">{note.number}</p>
                          <p className="text-sm text-slate-700">{note.reason}</p>
                          <p className="text-xs text-slate-500">
                            {formatCalendarDate(note.issueDate)}
                            {note.issuedBy ? ` · ${note.issuedBy.name}` : ''}
                          </p>
                        </div>
                        <p className="text-sm font-medium tabular-nums">−{formatKesExact(note.total)}</p>
                      </li>
                    ))}
                  </ul>
                )}
                {canManage && Number(invoice.balance) > 0 && <CreditNoteForm invoice={invoice} />}
              </CardBody>
            </Card>
          )}

          {issued && (
            <Card>
              <CardHeader title="Payments" description="Payments allocated to this invoice." />
              <CardBody>
                {invoice.allocations === undefined ? (
                  <p className="text-sm text-slate-600">
                    {formatKesExact(invoice.paid)} paid. Payment details are shown to finance, management and administrators.
                  </p>
                ) : invoice.allocations.length === 0 ? (
                  <p className="text-sm text-slate-600">No payments allocated yet.</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-slate-100">
                    {invoice.allocations.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0">
                        <div>
                          <Link href={paymentHref(a.payment.id)} className={`${linkClass} font-mono`}>
                            {a.payment.reference}
                          </Link>
                          <p className="text-xs text-slate-500">
                            {paymentMethodLabels[a.payment.method]} · received {formatDateTime(a.payment.receivedAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {!a.counts && <StatusBadge meta={paymentStatusMeta[a.payment.status]} />}
                          <span className={`text-sm font-medium tabular-nums ${a.counts ? '' : 'text-slate-400 line-through'}`}>
                            {formatKesExact(a.amount)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader title="Disputes" description="Open disputes block archiving the customer." />
            <CardBody className="flex flex-col gap-4">
              <DisputeList disputes={invoice.disputes} canResolve={can(DISPUTES_RESOLVE)} />
              {issued && can(DISPUTES_INVOICE_OPEN) && <OpenDisputeForm subject={{ invoiceId: invoice.id }} />}
            </CardBody>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader title="Amounts" description="Kenya shillings. Calculated by the system." />
            <CardBody className="flex flex-col gap-4">
              <Figures invoice={invoice} />
              {draft && canManage && (
                <div className="flex flex-col gap-3 border-t border-slate-100 pt-4">
                  <IssuePanel invoice={invoice} canOverride={can(CREDIT_OVERRIDE)} />
                  <ReasonAction
                    id="cancel-draft"
                    buttonLabel="Cancel draft"
                    confirmLabel="Cancel this draft"
                    prompt="Why is this draft cancelled?"
                    path={`invoices/${invoice.id}/cancel`}
                  />
                </div>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Details" />
            <CardBody>
              <DetailList
                columns={1}
                items={[
                  {
                    label: 'Customer',
                    value: (
                      <Link href={`/parties/${invoice.customer.id}`} className={linkClass}>
                        {invoice.customer.name}
                      </Link>
                    ),
                  },
                  ...(issued
                    ? [
                        { label: 'Billed to (as issued)', value: invoice.customerName ?? '—' },
                        { label: 'KRA PIN (as issued)', value: invoice.customerKraPin ?? 'Not recorded' },
                        { label: 'Issue date', value: invoice.issueDate ? formatCalendarDate(invoice.issueDate) : '—' },
                        { label: 'Due date', value: invoice.dueDate ? formatCalendarDate(invoice.dueDate) : '—' },
                        {
                          label: 'Issued',
                          value: `${invoice.issuedAt ? formatDateTime(invoice.issuedAt) : ''}${invoice.issuedBy ? ` by ${invoice.issuedBy.name}` : ''}`,
                        },
                      ]
                    : []),
                  {
                    label: 'Shipment',
                    value: (
                      <Link href={`/shipments/${encodeURIComponent(invoice.shipment.reference)}`} className={`${linkClass} font-mono`}>
                        {invoice.shipment.reference}
                      </Link>
                    ),
                  },
                  ...(invoice.otherInvoices.length > 0
                    ? [
                        {
                          label: 'Other invoices for this shipment',
                          value: (
                            <span className="flex flex-wrap gap-x-3">
                              {invoice.otherInvoices.map((other) => (
                                <Link key={other.id} href={invoiceHref(other.id)} className={`${linkClass} font-mono`}>
                                  {invoiceLabel(other)}
                                  {other.status === 'cancelled' ? ' (cancelled)' : ''}
                                </Link>
                              ))}
                            </span>
                          ),
                        },
                      ]
                    : []),
                  ...(invoice.notes ? [{ label: 'Notes', value: invoice.notes }] : []),
                  {
                    label: 'Created',
                    value: `${formatDateTime(invoice.createdAt)}${invoice.createdBy ? ` by ${invoice.createdBy.name}` : ''}`,
                  },
                ]}
              />
            </CardBody>
          </Card>
          {invoice.creditChecks && invoice.creditChecks.length > 0 && (
            <Card>
              <CardHeader title="Credit-limit decisions" />
              <CardBody>
                <ul className="flex flex-col gap-3 text-sm">
                  {invoice.creditChecks.map((c) => (
                    <li key={c.decidedAt} className="border-l-2 border-amber-300 pl-3">
                      <p className="font-medium text-slate-900">
                        {c.decision === 'proceed' ? 'Issued past the limit' : 'Stopped at the limit'}
                      </p>
                      <p className="text-slate-700">{c.reason}</p>
                      <p className="text-xs text-slate-500">
                        Limit {formatKesExact(c.creditLimit)} · owed {formatKesExact(c.exposure)} · this invoice{' '}
                        {formatKesExact(c.attemptedAmount)} · {formatDateTime(c.decidedAt)}
                        {c.decidedBy ? ` · ${c.decidedBy.name}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}
          <PendingNotice title="KRA eTIMS not connected">
            Issued invoices are locked as eTIMS requires, but they are not sent to KRA yet: that connection needs its own
            decision. Printing and emailing invoices are not built yet.
          </PendingNotice>
        </div>
      </div>
    </>
  );
}
