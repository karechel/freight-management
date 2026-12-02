'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CheckboxField, ErrorSummary, FormSection, TextField } from '@/components/ui/form';
import { useValidatedForm } from '@/components/ui/use-validated-form';
import { ApiError, backend } from '@/lib/api/browser';
import {
  roleSummaries,
  userFieldLabels,
  validateUserForm,
  type IssuedLink,
  type StaffAccount,
  type StaffRoleOption,
  type UserField,
  type UserFormValues,
} from '@/lib/users';
import { IssuedLinkPanel } from './issued-link-panel';

const FORM_ID = 'user';

/**
 * Invites a new staff member, or edits an account's name, email and roles. Roles the signed-in
 * person may not give (the admin role, unless they are an administrator) and their own roles are
 * shown but locked; the backend refuses them anyway.
 */
export function UserForm({
  account,
  roleOptions,
  actor,
}: {
  account?: StaffAccount;
  roleOptions: StaffRoleOption[];
  actor: { id: number; roles: string[] };
}) {
  const router = useRouter();
  const form = useValidatedForm<UserFormValues, UserField, UserFormValues>(
    FORM_ID,
    { name: account?.name ?? '', email: account?.email ?? '', roles: account?.roles ?? [] },
    validateUserForm,
    userFieldLabels,
  );
  const [serverErrors, setServerErrors] = useState<Partial<Record<UserField, string>>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<IssuedLink>();
  const self = account?.id === actor.id;
  const actorIsAdmin = actor.roles.includes('admin');

  function bind(name: 'name' | 'email') {
    const { id, error } = form.field(name);
    return {
      id,
      error: error ?? serverErrors[name],
      label: userFieldLabels[name],
      value: form.values[name],
      onChange: (value: string) => {
        setServerErrors((current) => ({ ...current, [name]: undefined }));
        form.set(name, value);
      },
    };
  }

  const locked = (code: string) => self || (code === 'admin' && !actorIsAdmin);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFailure(undefined);
    setServerErrors({});
    const input = form.submit();
    if (!input) return;
    setBusy(true);
    try {
      if (account) {
        await backend.patch(`users/${account.id}`, self ? { name: input.name, email: input.email } : input);
        router.push(`/users/${account.id}`);
        router.refresh();
      } else {
        setIssued(await backend.post<IssuedLink>('users', input));
        setBusy(false);
      }
    } catch (error) {
      if (error instanceof ApiError) {
        setServerErrors(error.fieldErrors as Partial<Record<UserField, string>>);
        setFailure(error.message);
      } else {
        setFailure('The account could not be saved. Try again.');
      }
      setBusy(false);
    }
  }

  if (issued) {
    return (
      <div className="flex flex-col gap-4">
        <IssuedLinkPanel issued={issued} />
        <div className="flex flex-wrap gap-2">
          <ButtonLink href={`/users/${issued.user.id}`}>Open the account</ButtonLink>
          <ButtonLink href="/users" variant="secondary">
            All staff
          </ButtonLink>
        </div>
      </div>
    );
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
        <FormSection title="Person">
          <TextField {...bind('name')} required maxLength={200} autoComplete="name" />
          <TextField {...bind('email')} type="email" required maxLength={254} autoComplete="email" />
        </FormSection>
        <fieldset
          id={`${FORM_ID}-roles`}
          tabIndex={-1}
          className="min-w-0 border-t border-slate-200 px-4 py-5 sm:px-5"
          aria-describedby={rolesError ? `${FORM_ID}-roles-error` : undefined}
        >
          <legend className="sr-only">Roles (required)</legend>
          <h2 className="text-sm font-semibold text-slate-900" aria-hidden="true">
            Roles <span className="text-red-700">*</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {self
              ? 'You cannot change your own roles. Ask another administrator.'
              : actorIsAdmin
                ? 'Changes apply from the person’s next action.'
                : 'Only an administrator can give the Administrator role.'}
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {roleOptions.map((role) => (
              <div key={role.code} className={locked(role.code) ? 'opacity-60' : undefined}>
                <CheckboxField
                  id={`${FORM_ID}-role-${role.code}`}
                  label={role.name}
                  hint={roleSummaries[role.code]}
                  checked={form.values.roles.includes(role.code)}
                  onChange={(on) => {
                    if (locked(role.code)) return;
                    form.update((values) => ({
                      ...values,
                      roles: on ? [...values.roles, role.code] : values.roles.filter((r) => r !== role.code),
                    }));
                  }}
                />
              </div>
            ))}
          </div>
          {rolesError && (
            <p id={`${FORM_ID}-roles-error`} className="mt-2 text-xs font-medium text-red-700">
              {rolesError}
            </p>
          )}
        </fieldset>
      </Card>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : account ? 'Save changes' : 'Create account and invitation link'}
        </Button>
        <ButtonLink href={account ? `/users/${account.id}` : '/users'} variant="secondary">
          Cancel
        </ButtonLink>
      </div>
    </form>
  );
}
