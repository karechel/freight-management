'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DateField, SelectField, TextAreaField } from '@/components/ui/form';
import { ApiError, backend } from '@/lib/api/browser';
import {
  addDays,
  DISPUTE_CATEGORIES,
  disputeCategoryLabels,
  lineErrors,
  nairobiToday,
  trimDecimal,
  type DisputeCategory,
  type InvoiceDetail,
  type LineInput,
} from '@/lib/finance';
import { formatKesExact } from '@/lib/format';
import { creditWarningOf, type CreditWarning } from '@/lib/live-quotations';
import { emptyLine, LineEditor, lineBody, newLineKey, type ChargeTypeOption } from './line-editor';

function Failure({ message, details = [] }: { message?: string; details?: string[] }) {
  if (!message) return null;
  return (
    <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
      <p className="font-medium">{message}</p>
      {details.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {details.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const failureOf = (error: unknown) =>
  error instanceof ApiError
    ? { message: error.message, fields: error.fieldErrors }
    : { message: 'That did not work. Try again.', fields: {} as Record<string, string> };

/** The draft's lines and notes, saved together. */
export function DraftEditor({ invoice }: { invoice: InvoiceDetail }) {
  const router = useRouter();
  const [chargeTypes, setChargeTypes] = useState<ChargeTypeOption[]>([]);
  const [lines, setLines] = useState<LineInput[]>(() =>
    invoice.lines.map((line) => ({
      key: newLineKey(),
      chargeTypeId: line.chargeTypeId ? String(line.chargeTypeId) : '',
      description: line.description,
      quantity: trimDecimal(line.quantity),
      unitPrice: line.unitPrice,
      taxRate: trimDecimal(line.taxRate),
    })),
  );
  const [notes, setNotes] = useState(invoice.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    backend
      .get<ChargeTypeOption[]>('charge-types')
      .then((types) => live && setChargeTypes(types))
      .catch(() => live && setChargeTypes([]));
    return () => {
      live = false;
    };
  }, []);

  async function save() {
    const found = lineErrors(lines);
    setErrors(found);
    setFailure(undefined);
    setSaved(false);
    if (Object.keys(found).length > 0) {
      setFailure('Check the highlighted lines.');
      return;
    }
    setBusy(true);
    try {
      await backend.patch(`invoices/${invoice.id}`, { lines: lineBody(lines, true), notes: notes.trim() || null });
      setSaved(true);
      router.refresh();
    } catch (error) {
      const { message, fields } = failureOf(error);
      setFailure(message);
      setErrors(fields);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <LineEditor
        idPrefix="draft-line"
        lines={lines}
        onChange={(next) => {
          setLines(next);
          setSaved(false);
        }}
        errors={errors}
        chargeTypes={chargeTypes}
      />
      <TextAreaField
        id="draft-notes"
        label="Notes printed on the invoice"
        value={notes}
        onChange={(value) => {
          setNotes(value);
          setSaved(false);
        }}
        rows={2}
        maxLength={1000}
      />
      <Failure message={failure} details={errors.lines ? [errors.lines] : []} />
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={busy}>
          {busy ? 'Savingâ€¦' : 'Save draft'}
        </Button>
        {saved && (
          <p role="status" className="text-sm text-emerald-800">
            Draft saved. Totals are updated above.
          </p>
        )}
      </div>
    </div>
  );
}

/** Issue a draft: dates, then the credit-limit decision if the backend warns. */
export function IssuePanel({ invoice, canOverride }: { invoice: InvoiceDetail; canOverride: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [issueDate, setIssueDate] = useState(nairobiToday);
  const [dueDate, setDueDate] = useState(() => addDays(nairobiToday(), invoice.customerTermsDays ?? 0));
  const [warning, setWarning] = useState<CreditWarning>();
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function issue(decision?: 'proceed' | 'blocked') {
    if (decision && !reason.trim()) {
      setErrors({ reason: 'Give a reason for your decision.' });
      return;
    }
    setBusy(true);
    setFailure(undefined);
    setErrors({});
    try {
      await backend.post(`invoices/${invoice.id}/issue`, {
        issueDate,
        dueDate,
        ...(decision ? { creditDecision: { decision, reason: reason.trim() } } : {}),
      });
      setOpen(false);
      router.refresh();
    } catch (error) {
      const found = error instanceof ApiError ? creditWarningOf(error.details) : undefined;
      if (found && !found.decision) {
        setWarning(found);
      } else {
        const { message, fields } = failureOf(error);
        setFailure(message);
        setErrors(fields);
        if (found?.decision === 'blocked') {
          setWarning(undefined);
          router.refresh();
        }
      }
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div>
        <Button onClick={() => setOpen(true)} disabled={invoice.lines.length === 0}>
          Issue invoice
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50/50 p-3">
      <p className="text-sm text-slate-800">
        Issuing gives the invoice its number and locks it. Later corrections are made with credit notes.
      </p>
      {/* One column: the panel sits in the narrow side column. */}
      <div className="grid grid-cols-1 gap-3">
        <DateField
          id="issue-date"
          label="Issue date"
          required
          value={issueDate}
          error={errors.issueDate}
          onChange={(value) => {
            setIssueDate(value);
            if (value) setDueDate(addDays(value, invoice.customerTermsDays ?? 0));
          }}
        />
        <DateField
          id="due-date"
          label="Due date"
          required
          value={dueDate}
          error={errors.dueDate}
          hint={
            invoice.customerTermsDays
              ? `The customer's terms are ${invoice.customerTermsDays} days.`
              : 'The customer has no payment terms, so it is due on the issue date.'
          }
          onChange={setDueDate}
        />
      </div>
      {warning && (
        <div role="alert" className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">Over the credit limit</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
            <dt>Outstanding balance</dt>
            <dd className="text-right tabular-nums">{formatKesExact(warning.exposure)}</dd>
            <dt>This invoice</dt>
            <dd className="text-right tabular-nums">{formatKesExact(warning.attemptedAmount)}</dd>
            <dt className="font-semibold">Credit limit</dt>
            <dd className="text-right font-semibold tabular-nums">{formatKesExact(warning.creditLimit)}</dd>
          </dl>
          <TextAreaField
            id="issue-credit-reason"
            label="Reason for your decision"
            required
            value={reason}
            onChange={setReason}
            rows={2}
            maxLength={500}
            error={errors.reason}
            hint="Recorded with your name and the time, against this invoice."
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => issue('blocked')}>
              Stop, keep it a draft
            </Button>
            {warning.canOverride && canOverride && (
              <Button size="sm" disabled={busy} onClick={() => issue('proceed')}>
                Issue past the limit
              </Button>
            )}
          </div>
        </div>
      )}
      <Failure message={failure} details={errors.lines ? [errors.lines] : []} />
      {!warning && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => issue()} disabled={busy}>
            {busy ? 'Issuingâ€¦' : 'Issue now'}
          </Button>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
            Not yet
          </Button>
        </div>
      )}
    </div>
  );
}

/** A small form that asks for a reason, then posts it. */
export function ReasonAction({
  id,
  buttonLabel,
  confirmLabel,
  prompt,
  path,
  field = 'reason',
  extra = {},
  variant = 'secondary',
}: {
  id: string;
  buttonLabel: string;
  confirmLabel: string;
  prompt: string;
  path: string;
  field?: string;
  extra?: Record<string, unknown>;
  variant?: 'primary' | 'secondary';
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!text.trim()) {
      setError('This field is required.');
      return;
    }
    setBusy(true);
    setError(undefined);
    setFailure(undefined);
    try {
      await backend.post(path, { ...extra, [field]: text.trim() });
      setOpen(false);
      setText('');
      router.refresh();
    } catch (caught) {
      const { message, fields } = failureOf(caught);
      setFailure(message);
      setError(fields[field]);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div>
        <Button variant={variant} size="sm" onClick={() => setOpen(true)}>
          {buttonLabel}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex w-full flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <TextAreaField id={id} label={prompt} required value={text} onChange={setText} rows={2} maxLength={1000} error={error} />
      <Failure message={failure} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={submit} disabled={busy}>
          {confirmLabel}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** A credit note against an issued invoice, for at most what is still owed. */
export function CreditNoteForm({ invoice }: { invoice: InvoiceDetail }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [issueDate, setIssueDate] = useState(nairobiToday);
  const [lines, setLines] = useState<LineInput[]>(() => [emptyLine()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit() {
    const found: Record<string, string> = {
      ...lineErrors(lines),
      ...(reason.trim() ? {} : { reason: 'Give the reason for the credit.' }),
    };
    if (lines.length === 0) found.lines = 'Add at least one line.';
    setErrors(found);
    setFailure(undefined);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await backend.post(`invoices/${invoice.id}/credit-notes`, { reason: reason.trim(), issueDate, lines: lineBody(lines, false) });
      setOpen(false);
      setReason('');
      setLines([emptyLine()]);
      router.refresh();
    } catch (error) {
      const { message, fields } = failureOf(error);
      setFailure(message);
      setErrors(fields);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div>
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
          Issue a credit note
        </Button>
      </div>
    );
  }
  return (
    <div className="flex w-full flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-sm text-slate-700">
        A credit note reduces what is owed on {invoice.number}, by at most {formatKesExact(invoice.balance)}. It is issued
        straight away with its own number.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextAreaField id="credit-reason" label="Reason" required value={reason} onChange={setReason} rows={2} maxLength={500} error={errors.reason} />
        <DateField id="credit-date" label="Issue date" required value={issueDate} onChange={setIssueDate} error={errors.issueDate} />
      </div>
      <LineEditor idPrefix="credit-line" lines={lines} onChange={setLines} errors={errors} />
      <Failure message={failure} details={errors.lines ? [errors.lines] : []} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={submit} disabled={busy}>
          {busy ? 'Issuingâ€¦' : 'Issue credit note'}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * Opens a dispute on an invoice (with its customer) or a shipment (with its customer, carrier or
 * agent). Phase 4B: finance opens invoice disputes, operations opens shipment disputes.
 */
export function OpenDisputeForm({
  subject,
  parties,
}: {
  subject: { invoiceId: number } | { shipmentReference: string };
  /** Who a shipment dispute can be with; the first is the default. */
  parties?: { id: number; name: string; role: string }[];
}) {
  const router = useRouter();
  const onInvoice = 'invoiceId' in subject;
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<DisputeCategory | ''>(onInvoice ? 'billing' : '');
  const [partyId, setPartyId] = useState(parties?.[0] ? String(parties[0].id) : '');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit() {
    const found: Record<string, string> = {};
    if (!reason.trim()) found.reason = 'Describe what is disputed.';
    if (!category) found.category = 'Choose a category.';
    setErrors(found);
    setFailure(undefined);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await backend.post('disputes', {
        ...subject,
        ...(onInvoice ? {} : { partyId: Number(partyId) }),
        category,
        reason: reason.trim(),
      });
      setOpen(false);
      setReason('');
      router.refresh();
    } catch (error) {
      const { message, fields } = failureOf(error);
      setFailure(message);
      setErrors(fields);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div>
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
          Open a dispute
        </Button>
      </div>
    );
  }
  return (
    <div className="flex w-full flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SelectField
          id="dispute-category"
          label="Category"
          required
          value={category}
          placeholder={onInvoice ? undefined : 'Chooseâ€¦'}
          options={DISPUTE_CATEGORIES.map((c) => ({ value: c, label: disputeCategoryLabels[c] }))}
          onChange={(value) => setCategory(value as DisputeCategory)}
          error={errors.category}
        />
        {parties && (
          <SelectField
            id="dispute-party"
            label="With"
            required
            value={partyId}
            options={parties.map((p) => ({ value: String(p.id), label: `${p.name} (${p.role})` }))}
            onChange={setPartyId}
            error={errors.partyId}
          />
        )}
      </div>
      <TextAreaField
        id="dispute-reason"
        label="What is disputed"
        required
        value={reason}
        onChange={setReason}
        rows={3}
        maxLength={1000}
        error={errors.reason}
        hint="While the dispute is open, this party cannot be archived."
      />
      <Failure message={failure} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={submit} disabled={busy}>
          {busy ? 'Openingâ€¦' : 'Open dispute'}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Starts a draft invoice for a shipment and opens it. */
export function CreateInvoiceButton({ shipmentReference, label = 'Create draft invoice' }: { shipmentReference: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  async function create() {
    setBusy(true);
    setFailure(undefined);
    try {
      const draft = await backend.post<{ id: number }>('invoices', { shipmentReference });
      router.push(`/finance/invoices/${draft.id}`);
    } catch (error) {
      setFailure(failureOf(error).message);
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <Button size="sm" onClick={create} disabled={busy}>
        {busy ? 'Creatingâ€¦' : label}
      </Button>
      <Failure message={failure} />
    </div>
  );
}
