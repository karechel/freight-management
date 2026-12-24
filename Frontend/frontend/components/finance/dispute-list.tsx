import Link from 'next/link';
import { StatusBadge } from '@/components/ui/badge';
import { disputeCategoryLabels, disputeStatusMeta, invoiceHref, type DisputeView } from '@/lib/finance';
import { formatDateTime } from '@/lib/format';
import { ReasonAction } from './invoice-actions';

const linkClass =
  'rounded font-medium text-blue-700 hover:text-blue-900 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600';

function Subject({ dispute }: { dispute: DisputeView }) {
  const { subject } = dispute;
  if (subject.type === 'invoice') {
    return (
      <Link href={invoiceHref(subject.id)} className={`${linkClass} font-mono`}>
        {subject.number ?? `Draft ${subject.id}`}
      </Link>
    );
  }
  if (subject.type === 'shipment') {
    return (
      <Link href={`/shipments/${encodeURIComponent(subject.reference)}`} className={`${linkClass} font-mono`}>
        {subject.reference}
      </Link>
    );
  }
  return <span>Supplier expense</span>;
}

/** Disputes with who they are with, and, for those allowed, a way to resolve open ones. */
export function DisputeList({
  disputes,
  canResolve,
  showSubject = false,
  empty = 'No disputes.',
}: {
  disputes: DisputeView[];
  canResolve: boolean;
  /** Show the invoice or shipment each dispute is on (for lists across records). */
  showSubject?: boolean;
  empty?: string;
}) {
  if (disputes.length === 0) return <p className="text-sm text-slate-600">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y divide-slate-100">
      {disputes.map((d) => (
        <li key={d.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge meta={disputeStatusMeta[d.status]} />
            <span className="text-sm font-medium text-slate-900">{disputeCategoryLabels[d.category]}</span>
            <span className="text-sm text-slate-600">with {d.party.name}</span>
            {showSubject && (
              <span className="text-sm text-slate-600">
                on <Subject dispute={d} />
              </span>
            )}
          </div>
          <p className="text-sm whitespace-pre-line text-slate-800">{d.reason}</p>
          <p className="text-xs text-slate-500">
            Opened {formatDateTime(d.openedAt)}
            {d.openedBy ? ` by ${d.openedBy.name}` : ''}
          </p>
          {d.status === 'resolved' && (
            <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              <p className="whitespace-pre-line">{d.resolution}</p>
              <p className="mt-1 text-xs text-emerald-800">
                Resolved {d.resolvedAt ? formatDateTime(d.resolvedAt) : ''}
                {d.resolvedBy ? ` by ${d.resolvedBy.name}` : ''}
              </p>
            </div>
          )}
          {d.status === 'open' && canResolve && (
            <div>
              <ReasonAction
                id={`resolve-${d.id}`}
                buttonLabel="Resolve"
                confirmLabel="Mark resolved"
                prompt="How was it resolved?"
                field="resolution"
                path={`disputes/${d.id}/resolve`}
              />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
