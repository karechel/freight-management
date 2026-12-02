'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useCurrentUser } from '@/components/layout/current-user';
import { Button, ButtonLink } from '@/components/ui/button';
import { ErrorSummary, TextField } from '@/components/ui/form';
import { useValidatedForm } from '@/components/ui/use-validated-form';
import { ApiError, backend, signInRequest } from '@/lib/api/browser';
import { formatDateTime } from '@/lib/format';
import { MIN_PASSWORD_LENGTH, type LinkPurpose } from '@/lib/users';

type Field = 'password' | 'confirm';
const FORM_ID = 'account-setup';
const labels: Record<Field, string> = { password: 'New password', confirm: 'Repeat the password' };

function validate(values: Record<Field, string>) {
  const errors: Partial<Record<Field, string>> = {};
  if (values.password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Use at least ${MIN_PASSWORD_LENGTH} characters. A short phrase of several words works well.`;
  }
  if (values.confirm !== values.password) errors.confirm = 'The two passwords do not match.';
  return { errors, input: Object.keys(errors).length === 0 ? values : undefined };
}

interface LinkInfo {
  email: string;
  name: string | null;
  purpose: LinkPurpose;
  expiresAt: string;
}

type State =
  | { kind: 'loading' }
  | { kind: 'invalid'; message: string }
  | { kind: 'ready'; token: string; info: LinkInfo };

/**
 * Opened from a one-time setup or reset link. The token is after "#", so it never reaches any
 * server log; it is read here and sent only to the API. On success the person is signed in.
 */
export function AccountSetupForm() {
  const router = useRouter();
  const { signedIn } = useCurrentUser();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const form = useValidatedForm<Record<Field, string>, Field, Record<Field, string>>(
    FORM_ID,
    { password: '', confirm: '' },
    validate,
    labels,
  );
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const token = window.location.hash.slice(1);
    // Take the token out of the address bar and browser history once it has been read.
    window.history.replaceState(null, '', window.location.pathname);
    const check = token
      ? backend.get<LinkInfo>(`auth/links/${encodeURIComponent(token)}`)
      : Promise.reject(new ApiError(400, 'This page needs the link you were sent. Open it again from the message.'));
    check
      .then((info) => setState({ kind: 'ready', token, info }))
      .catch((error) =>
        setState({
          kind: 'invalid',
          message: error instanceof ApiError ? error.message : 'The link could not be checked. Try again.',
        }),
      );
  }, []);

  if (state.kind === 'loading') return <p className="text-sm text-slate-600">Checking your link…</p>;
  if (state.kind === 'invalid') {
    return (
      <div className="space-y-3">
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {state.message}
        </p>
        <ButtonLink href="/login" variant="secondary">
          Go to sign in
        </ButtonLink>
      </div>
    );
  }

  const { token, info } = state;
  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFailure(undefined);
    const input = form.submit();
    if (!input) return;
    setBusy(true);
    try {
      await backend.post(`auth/links/${encodeURIComponent(token)}`, { password: input.password });
      const { user } = await signInRequest(info.email, input.password);
      signedIn(user);
      router.push('/');
    } catch (error) {
      setFailure(error instanceof ApiError ? error.message : 'Your password could not be saved. Try again.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <p className="text-sm text-slate-700">
        {info.purpose === 'setup' ? 'Welcome' : 'Hello'}
        {info.name ? `, ${info.name}` : ''}. Choose a password for <span className="font-medium">{info.email}</span>. This
        link works once, until {formatDateTime(info.expiresAt)}.
      </p>
      <ErrorSummary id={form.summaryId} errors={form.summary} />
      {failure && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {failure}
        </p>
      )}
      {/* Lets password managers save the new password against the right account. */}
      <input type="email" name="username" autoComplete="username" value={info.email} readOnly hidden />
      <TextField
        {...form.field('password')}
        label={labels.password}
        type="password"
        autoComplete="new-password"
        required
        hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
        value={form.values.password}
        onChange={(value) => form.set('password', value)}
      />
      <TextField
        {...form.field('confirm')}
        label={labels.confirm}
        type="password"
        autoComplete="new-password"
        required
        value={form.values.confirm}
        onChange={(value) => form.set('confirm', value)}
      />
      <Button type="submit" disabled={busy} className="w-full">
        {busy ? 'Saving…' : info.purpose === 'setup' ? 'Set password and sign in' : 'Change password and sign in'}
      </Button>
    </form>
  );
}
