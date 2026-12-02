'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CheckboxField, ErrorSummary, FormSection, TextAreaField, TextField } from '@/components/ui/form';
import { useValidatedForm } from '@/components/ui/use-validated-form';
import { ApiError, backend } from '@/lib/api/browser';
import {
  customerFieldLabels,
  customerFormValues,
  validateCustomerForm,
  type CustomerField,
  type CustomerFormValues,
} from '@/lib/customer-form';
import type { CustomerDetail } from '@/lib/customers';
import { PARTNER_ROLES, partnerRoleLabels, type PartnerDetail, type PartnerRole } from '@/lib/partners';

const FORM_ID = 'partner';

type Field = CustomerField | 'roles';
type Values = CustomerFormValues & { roles: PartnerRole[] };

const labels: Partial<Record<Field, string>> = { roles: 'Type', ...customerFieldLabels };

/** Company details only: payment terms, credit limits and account status are for customers. */
function validate(values: Values, creating: boolean) {
  const { errors, input } = validateCustomerForm(values, { details: true, billing: false, status: false });
  const all: Partial<Record<Field, string>> = { ...errors };
  if (creating && values.roles.length === 0) all.roles = 'Choose at least one type.';
  const ok = Object.keys(all).length === 0 && input;
  return { errors: all, input: ok ? { ...input, ...(creating ? { roles: values.roles } : {}) } : undefined };
}

export function PartnerForm({ partner }: { partner?: PartnerDetail }) {
  const router = useRouter();
  const creating = !partner;
  const form = useValidatedForm<Values, Field, Record<string, unknown>>(
    FORM_ID,
    {
      // The shared form defaults to Kenya; partners are often abroad, so start blank.
      ...customerFormValues(partner as unknown as CustomerDetail | undefined),
      country: partner?.country ?? '',
      roles: [],
    },
    (values) => validate(values, creating),
    labels,
  );
  const [serverErrors, setServerErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const cancelHref = partner ? `/agents/${partner.id}` : '/agents';

  function bind(name: CustomerField) {
    const { id, error } = form.field(name);
    return {
      id,
      error: error ?? serverErrors[name],
      label: customerFieldLabels[name],
      value: form.values[name] as string,
      onChange: (value: string) => {
        setServerErrors((current) => ({ ...current, [name]: undefined }));
        form.set(name, value as never);
      },
    };
  }

  function toggleRole(role: PartnerRole, on: boolean) {
    form.update((values) => ({
      ...values,
      roles: on ? [...values.roles, role] : values.roles.filter((r) => r !== role),
    }));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFailure(undefined);
    setServerErrors({});
    const input = form.submit();
    if (!input) return;
    setBusy(true);
    try {
      const saved = partner
        ? await backend.patch<PartnerDetail>(`parties/${partner.id}`, input)
        : await backend.post<PartnerDetail>('parties', input);
      router.push(`/agents/${saved.id}`);
      router.refresh();
    } catch (error) {
      if (error instanceof ApiError) {
        setServerErrors(error.fieldErrors as Partial<Record<Field, string>>);
        setFailure(error.message);
      } else {
        setFailure('The partner could not be saved. Try again.');
      }
      setBusy(false);
    }
  }

  const rolesError = form.errors.roles ?? serverErrors.roles;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <ErrorSummary id={form.summaryId} errors={form.summary} />
      {failure && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {failure}
        </p>
      )}
      <Card>
        {creating && (
          <fieldset
            id={`${FORM_ID}-roles`}
            tabIndex={-1}
            aria-describedby={rolesError ? `${FORM_ID}-roles-error` : undefined}
            className="min-w-0 px-4 py-5 sm:px-5"
          >
            <legend className="sr-only">Type (required)</legend>
            <h2 className="text-sm font-semibold text-slate-900" aria-hidden="true">
              Type <span className="text-red-700">*</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">Choose every type that applies. It cannot be changed later.</p>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {PARTNER_ROLES.map((role) => (
                <CheckboxField
                  key={role}
                  id={`${FORM_ID}-role-${role}`}
                  label={partnerRoleLabels[role].label}
                  hint={partnerRoleLabels[role].hint}
                  checked={form.values.roles.includes(role)}
                  onChange={(on) => toggleRole(role, on)}
                />
              ))}
            </div>
            {rolesError && (
              <p id={`${FORM_ID}-roles-error`} className="mt-2 text-xs font-medium text-red-700">
                {rolesError}
              </p>
            )}
          </fieldset>
        )}
        <FormSection title="Company">
          <TextField {...bind('name')} required maxLength={200} />
          <TextField {...bind('legalName')} maxLength={200} />
          <TextField {...bind('kraPin')} maxLength={20} hint="For Kenyan companies." />
        </FormSection>
        <FormSection title="Contact details" description="People at this company are added on the partner’s page.">
          <TextField {...bind('email')} type="email" maxLength={254} />
          <TextField {...bind('phone')} maxLength={20} />
          <TextField {...bind('city')} maxLength={100} />
          <TextField {...bind('country')} maxLength={100} />
          <TextAreaField {...bind('address')} maxLength={500} className="sm:col-span-2" />
        </FormSection>
        <FormSection title="Notes">
          <TextAreaField {...bind('notes')} maxLength={2000} className="sm:col-span-2 lg:col-span-3" />
        </FormSection>
      </Card>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : partner ? 'Save changes' : 'Create partner'}
        </Button>
        <ButtonLink href={cancelHref} variant="secondary">
          Cancel
        </ButtonLink>
      </div>
    </form>
  );
}
