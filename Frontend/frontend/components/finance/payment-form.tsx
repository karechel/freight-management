'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DateField, ErrorSummary, SelectField, TextAreaField, TextField, type SummaryError } from '@/components/ui/form';
import { ApiError, backend } from '@/lib/api/browser';
import { fromDateTimeInput, nowDateTimeInput } from '@/lib/dates';
import {
  formatCalendarDate,
  invoiceLabel,
  isMoneyText,
  paymentHref,
  type InvoiceSummary,
  type Page,
  type PaymentMethod,
} from '@/lib/finance';
import { formatKesExact } from '@/lib/format';
import type { PartyRef } from '@/lib/live-quotations';

const FIELD_LABELS: Record<string, string> = {
  customerId: 'Customer',
  amount: 'Amount',
  receivedAt: 'Received',
  externalReference: 'Bank reference',
  chequeNumber: 'Cheque number',
  chequeBank: 'Bank',
  allocations: 'Allocations',
};

/**
 * Records a cheque or bank transfer and, optionally, which of the customer's outstanding invoices it
 * pays. Anything not allocated stays as customer credit and can be allocated later. The backend
 * checks every amount against the invoice balances and the payment.
 */
export function PaymentForm({ customers, initialCustomerId }: { customers: PartyRef[]; initialCustomerId?: number }) {
  const router = useRouter();
  const [customerId, setCustomerId] = useState(initialCustomerId ? String(initialCustomerId) : '');
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer');
  const [amount, setAmount] = useState('');
  const [receivedAt, setReceivedAt] = useState(nowDateTimeInput);
  const [externalReference, setExternalReference] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeBank, setChequeBank] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [notes, setNotes] = useState('');
  const [invoices, setInvoices] = useState<InvoiceSummary[] | null>(null);
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!customerId) return;
    let live = true;
    backend
      .get<Page<InvoiceSummary>>(`invoices?customerId=${customerId}&state=outstanding&limit=200`)
      .then((page) => live && setInvoices(page.items))
      .catch(() => live && setInvoices([]));
    return () => {
      live = false;
    };
  }, [customerId]);

  function validate() {
    const found: Record<string, string> = {};
    if (!customerId) found.customerId = 'Select the customer.';
    if (!isMoneyText(amount)) found.amount = 'Enter an amount above zero, with up to 2 decimal places and no commas.';
    if (!receivedAt) found.receivedAt = 'Enter when the payment was received.';
    if (method === 'bank_transfer' && !externalReference.trim()) found.externalReference = "Enter the bank's reference.";
    if (method === 'cheque') {
      if (!chequeNumber.trim()) found.chequeNumber = 'Enter the cheque number.';
      if (!chequeBank.trim()) found.chequeBank = 'Enter the bank the cheque is drawn on.';
    }
    Object.entries(amounts).forEach(([id, value]) => {
      if (value.trim() && !isMoneyText(value)) found[`allocation-${id}`] = 'Enter an amount above zero, or leave it empty.';
    });
    return found;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const found = validate();
    setErrors(found);
    setFailure(undefined);
    if (Object.keys(found).length > 0) {
      requestAnimationFrame(() => document.getElementById('payment-errors')?.focus());
      return;
    }
    setBusy(true);
    try {
      const allocations = Object.entries(amounts)
        .filter(([, value]) => value.trim())
        .map(([invoiceId, value]) => ({ invoiceId: Number(invoiceId), amount: value.trim() }));
      const payment = await backend.post<{ id: number }>('payments', {
        customerId: Number(customerId),
        method,
        amount: amount.trim(),
        receivedAt: fromDateTimeInput(receivedAt),
        externalReference: method === 'bank_transfer' ? externalReference.trim() : null,
        chequeNumber: method === 'cheque' ? chequeNumber.trim() : null,
        chequeBank: method === 'cheque' ? chequeBank.trim() : null,
        chequeDate: method === 'cheque' && chequeDate ? chequeDate : null,
        notes: notes.trim() || null,
        allocations,
      });
      router.push(paymentHref(payment.id));
    } catch (error) {
      if (error instanceof ApiError) {
        setFailure(error.message);
        // Allocation problems come back as allocations.N.field; show them on that invoice's row.
        const fields: Record<string, string> = {};
        const listed = Object.entries(amounts).filter(([, value]) => value.trim());
        for (const detail of error.details) {
          const match = /^allocations\.(\d+)\./.exec(detail.field);
          if (match && listed[Number(match[1])]) fields[`allocation-${listed[Number(match[1])][0]}`] = detail.messages[0];
          else fields[detail.field] = detail.messages[0];
        }
        setErrors(fields);
      } else {
        setFailure('The payment could not be saved. Try again.');
      }
      setBusy(false);
    }
  }

  const summary: SummaryError[] = Object.entries(errors).map(([field, message]) => ({
    id: field.startsWith('allocation-') ? field : `payment-${field}`,
    label: FIELD_LABELS[field] ?? 'Allocation',
    message,
  }));

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      <ErrorSummary id="payment-errors" errors={summary} />
      {failure && summary.length === 0 && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {failure}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <SelectField
          id="payment-customerId"
          label="Customer"
          required
          value={customerId}
          placeholder="Select the customer"
          options={customers.map((c) => ({ value: String(c.id), label: c.name }))}
          error={errors.customerId}
          onChange={(value) => {
            setCustomerId(value);
            setInvoices(null);
            setAmounts({});
          }}
        />
        <SelectField
          id="payment-method"
          label="Method"
          required
          value={method}
          options={[
            { value: 'bank_transfer', label: 'Bank transfer' },
            { value: 'cheque', label: 'Cheque' },
          ]}
          hint="M-Pesa is not used."
          onChange={(value) => setMethod(value as PaymentMethod)}
        />
        <TextField
          id="payment-amount"
          label="Amount (KES)"
          required
          inputMode="decimal"
          value={amount}
          error={errors.amount}
          onChange={setAmount}
        />
        <DateField
          id="payment-receivedAt"
          label="Received"
          required
          withTime
          value={receivedAt}
          error={errors.receivedAt}
          onChange={setReceivedAt}
          onNow={() => setReceivedAt(nowDateTimeInput())}
        />
        {method === 'bank_transfer' ? (
          <TextField
            id="payment-externalReference"
            label="Bank reference"
            required
            value={externalReference}
            maxLength={80}
            error={errors.externalReference}
            hint="From the bank statement. Each transfer can be recorded only once."
            onChange={setExternalReference}
          />
        ) : (
          <>
            <TextField
              id="payment-chequeNumber"
              label="Cheque number"
              required
              value={chequeNumber}
              maxLength={40}
              error={errors.chequeNumber}
              onChange={setChequeNumber}
            />
            <TextField
              id="payment-chequeBank"
              label="Bank"
              required
              value={chequeBank}
              maxLength={80}
              error={errors.chequeBank}
              onChange={setChequeBank}
            />
            <DateField id="payment-chequeDate" label="Date on the cheque" value={chequeDate} onChange={setChequeDate} />
          </>
        )}
        <TextAreaField id="payment-notes" label="Notes" value={notes} onChange={setNotes} rows={2} maxLength={1000} className="sm:col-span-2" />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-semibold text-slate-900">Invoices this payment settles</legend>
        <p className="text-xs text-slate-500">
          Optional. Enter how much goes to each invoice; what is left stays as customer credit to allocate later.
        </p>
        {errors.allocations && <p className="text-xs font-medium text-red-700">{errors.allocations}</p>}
        {!customerId ? (
          <p className="text-sm text-slate-600">Select the customer to see their outstanding invoices.</p>
        ) : invoices === null ? (
          <p className="text-sm text-slate-600">Loading outstanding invoices…</p>
        ) : invoices.length === 0 ? (
          <p className="text-sm text-slate-600">This customer has no outstanding invoices.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {invoices.map((inv) => {
              const id = `allocation-${inv.id}`;
              return (
                <li key={inv.id} className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 px-3 py-2">
                  <div className="min-w-40 flex-1">
                    <p className="font-mono text-sm font-medium text-slate-900">{invoiceLabel(inv)}</p>
                    <p className="text-xs text-slate-500">
                      {formatKesExact(inv.balance)} owed{inv.dueDate ? ` · due ${formatCalendarDate(inv.dueDate)}` : ''}
                    </p>
                  </div>
                  <TextField
                    id={id}
                    label="Amount to allocate"
                    inputMode="decimal"
                    value={amounts[inv.id] ?? ''}
                    error={errors[id]}
                    className="w-44"
                    onChange={(value) => setAmounts((current) => ({ ...current, [inv.id]: value }))}
                  />
                  <Button variant="ghost" size="sm" onClick={() => setAmounts((current) => ({ ...current, [inv.id]: inv.balance }))}>
                    Pay in full<span className="sr-only"> {invoiceLabel(inv)}</span>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Record payment'}
        </Button>
      </div>
    </form>
  );
}
