import Link from 'next/link';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { invoiceHref, invoiceLabel, invoiceStateMeta, type DisputeView, type InvoiceSummary } from '@/lib/finance';
import { formatKesExact } from '@/lib/format';
import { DisputeList } from './dispute-list';
import { CreateInvoiceButton, OpenDisputeForm } from './invoice-actions';

/**
 * Invoices and disputes on a live shipment (Phase 4B). Invoices appear only for those who may view
 * them; disputes for anyone who views the shipment.
 */
export function ShipmentFinance({
  reference,
  invoices,
  disputes,
  parties,
  canCreateInvoice,
  canOpenDispute,
  canResolve,
}: {
  reference: string;
  /** Null when the user may not view invoices. */
  invoices: InvoiceSummary[] | null;
  disputes: DisputeView[] | null;
  parties: { id: number; name: string; role: string }[];
  canCreateInvoice: boolean;
  canOpenDispute: boolean;
  canResolve: boolean;
}) {
  const live = invoices?.filter((i) => i.status !== 'cancelled') ?? [];
  return (
    <>
      {invoices && (
        <Card>
          <CardHeader title="Billing" description="Invoices for this shipment. Later ones are supplementary." />
          <CardBody className="flex flex-col gap-4">
            {invoices.length === 0 ? (
              <p className="text-sm text-slate-600">Not invoiced yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-slate-100">
                {invoices.map((inv) => (
                  <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0">
                    <div>
                      <Link
                        href={invoiceHref(inv.id)}
                        className="rounded font-mono text-sm font-medium text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                      >
                        {invoiceLabel(inv)}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {formatKesExact(inv.total)}
                        {inv.status === 'issued' ? ` · ${formatKesExact(inv.balance)} owed` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge meta={invoiceStateMeta[inv.state]} />
                      {inv.openDisputes > 0 && <Badge tone="warning">Disputed</Badge>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {canCreateInvoice && (
              <CreateInvoiceButton
                shipmentReference={reference}
                label={live.length === 0 ? 'Create draft invoice' : 'Create supplementary invoice'}
              />
            )}
          </CardBody>
        </Card>
      )}
      {disputes && (
        <Card>
          <CardHeader title="Disputes" description="Cargo claims, customs queries and other disagreements about this shipment." />
          <CardBody className="flex flex-col gap-4">
            <DisputeList disputes={disputes} canResolve={canResolve} showSubject empty="No disputes on this shipment." />
            {canOpenDispute && <OpenDisputeForm subject={{ shipmentReference: reference }} parties={parties} />}
          </CardBody>
        </Card>
      )}
    </>
  );
}
