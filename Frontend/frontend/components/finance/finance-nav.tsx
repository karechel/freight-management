import Link from 'next/link';

const tabs = [
  { href: '/finance', label: 'Invoices' },
  { href: '/finance/payments', label: 'Payments' },
  { href: '/finance/disputes', label: 'Disputes' },
] as const;

/** Links between the finance lists. The current one is marked for assistive technology. */
export function FinanceNav({ current, show }: { current: (typeof tabs)[number]['href']; show: Record<string, boolean> }) {
  return (
    <nav aria-label="Finance" className="mb-6 flex flex-wrap gap-1 border-b border-slate-200">
      {tabs
        .filter((tab) => show[tab.href] !== false)
        .map((tab) => {
          const active = tab.href === current;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={`-mb-px rounded-t-md border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-blue-600 ${
                active ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
    </nav>
  );
}

/** A count that links to the list it summarises. */
export function CountTile({ label, value, detail, href }: { label: string; value: number | null; detail: string; href: string }) {
  return (
    <Link
      href={href}
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs hover:border-blue-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
    >
      <p className="text-sm font-medium text-slate-600">{label}</p>
      <p className="mt-2 text-xl font-semibold text-slate-900 tabular-nums">{value === null ? '—' : value}</p>
      <p className="mt-1 text-xs text-slate-500">{detail}</p>
    </Link>
  );
}

/** Previous/next links for a paged list. */
export function Pager({ page, pageSize, total, hrefFor }: { page: number; pageSize: number; total: number; hrefFor: (page: number) => string }) {
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm text-slate-600 sm:px-5">
      <p>{first > total ? `${total} in total` : `Showing ${first}–${last} of ${total}`}</p>
      <div className="flex gap-2">
        {page > 1 && (
          <Link href={hrefFor(page - 1)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600">
            Previous
          </Link>
        )}
        {last < total && (
          <Link href={hrefFor(page + 1)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600">
            Next
          </Link>
        )}
      </div>
    </div>
  );
}
