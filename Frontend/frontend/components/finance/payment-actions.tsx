'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/form';
import { ApiError, backend } from '@/lib/api/browser';
import { invoiceLabel, isMoneyText, type InvoiceSummary, type Page, type PaymentView } from '@/lib/finance';
import { formatKesExact } from '@/lib/format';
import { ReasonAction } from './invoice-actions';

/** Clear, bounce, cancel or reconcile a payment; each is offered only when it is allowed. */
export function PaymentActions({ payment }: { payment: PaymentView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const live = payment.status === 'received' || payment.status === 'cleared';
  const reconciled = payment.reconciledAt !== null;
  if (!live) return null;

  async function post(action: 'clear' | 'reconcile') {
    setBusy(true);
    setFailure(undefined);
    try {
      await backend.post(`payments/${payment.id}/${action}`, {});
      router.refresh();
    } catch (error) {
      setFailure(error instanceof ApiError ? error.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {payment.method === 'cheque' && payment.status === 'received' && (
          <Button size="sm" onClick={() => post('clear')} disabled={busy}>
            Mark cheque cleared
          </Button>
        )}
        {payment.status === 'cleared' && !reconciled && (
          <Button size="sm" variant="secondary" onClick={() => post('reconcile')} disabled={busy}>
            Mark reconciled with the bank statement
          </Button>
        )}
      </div>
      {payment.method === 'cheque' && !reconciled && (
        <ReasonAction
          id="bounce-reason"
          buttonLabel="Cheque bounced"
          confirmLabel="Mark bounced"
          prompt="Why did it bounce (as the bank gave it)?"
          path={`payments/${payment.id}/bounce`}
        />
      )}
      {!reconciled && (
        <ReasonAction
          id="cancel-reason"
          buttonLabel="Cancel payment"
          confirmLabel="Cancel this payment"
          prompt="Why is it cancelled (for example, recorded in error)?"
          path={`payments/${payment.id}/cancel`}
        />
      )}
      {failure && (
        <p role="alert" className="text-sm font-medium text-red-700">
          {failure}
        </p>
      )}
    </div>
  );
}

/** Allocates what is left of a payment to the customer's outstanding invoices. */
export function AllocateForm({ payment }: { payment: PaymentView }) {
  const router = useRouter();
  const [invoices, setInvoices] = useState<InvoiceSummary[] | null>(null);
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    backend
      .get<Page<InvoiceSummary>>(`invoices?customerId=${payment.customer.id}&state=outstanding&limit=200`)
      .then((page) => live && setInvoices(page.items))
      .catch(() => live && setInvoices([]));
    return () => {
      live = false;
    };
  }, [payment.customer.id, payment.updatedAt]);

  async function submit() {
    const listed = Object.entries(amounts).filter(([, value]) => value.trim());
    const found: Record<string, string> = {};
    listed.forEach(([id, value]) => {
      if (!isMoneyText(value)) found[id] = 'Enter an amount above zero.';
    });
    if (listed.length === 0) setFailure('Enter an amount for at least one invoice.');
    setErrors(found);
    if (listed.length === 0 || Object.keys(found).length > 0) return;
    setBusy(true);
    setFailure(undefined);
    try {
      await backend.post(`payments/${payment.id}/allocations`, {
        allocations: listed.map(([id, value]) => ({ invoiceId: Number(id), amount: value.trim() })),
      });
      setAmounts({});
      router.refresh();
    } catch (error) {
      if (error instanceof ApiError) {
        setFailure(error.message === 'Validation failed' ? 'Check the amounts.' : error.message);
        const fields: Record<string, string> = {};
        for (const detail of error.details) {
          const match = /^allocations\.(\d+)\./.exec(detail.field);
          if (match && listed[Number(match[1])]) fields[listed[Number(match[1])][0]] = detail.messages[0];
          else setFailure(detail.messages[0]);
        }
        setErrors(fields);
      } else {
        setFailure('That did not work. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (invoices === null) return <p className="text-sm text-slate-600">Loading outstanding invoices…</p>;
  if (invoices.length === 0) {
    return <p className="text-sm text-slate-600">{payment.customer.name} has no outstanding invoices. The money stays as credit.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {invoices.map((inv) => (
          <li key={inv.id} className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 px-3 py-2">
            <div className="min-w-40 flex-1">
              <p className="font-mono text-sm font-medium text-slate-900">{invoiceLabel(inv)}</p>
              <p className="text-xs text-slate-500">{formatKesExact(inv.balance)} owed</p>
            </div>
            <TextField
              id={`allocate-${inv.id}`}
              label="Amount"
              inputMode="decimal"
              value={amounts[inv.id] ?? ''}
              error={errors[inv.id]}
              className="w-40"
              onChange={(value) => setAmounts((current) => ({ ...current, [inv.id]: value }))}
            />
          </li>
        ))}
      </ul>
      {failure && (
        <p role="alert" className="text-sm font-medium text-red-700">
          {failure}
        </p>
      )}
      <div>
        <Button size="sm" onClick={submit} disabled={busy}>
          {busy ? 'Allocating…' : 'Allocate'}
        </Button>
      </div>
    </div>
  );
}
