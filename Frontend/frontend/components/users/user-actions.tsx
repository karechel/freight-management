'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError, backend } from '@/lib/api/browser';
import type { IssuedLink, StaffAccount } from '@/lib/users';
import { IssuedLinkPanel } from './issued-link-panel';

type Action = 'invitation' | 'password-reset' | 'disable' | 'enable';

const labels: Record<Action, string> = {
  invitation: 'Send a new invitation link',
  'password-reset': 'Create a password reset link',
  disable: 'Disable account',
  enable: 'Re-enable account',
};

/** Account actions. Disabling asks for confirmation; links are shown once, to copy. */
export function UserActions({ account, isSelf }: { account: StaffAccount; isSelf: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [issued, setIssued] = useState<IssuedLink>();

  const actions: Action[] =
    account.status === 'disabled'
      ? ['enable']
      : [account.status === 'invited' ? 'invitation' : 'password-reset', ...(isSelf ? [] : ['disable' as const])];

  async function run(action: Action) {
    setBusy(true);
    setFailure(undefined);
    try {
      const result = await backend.post<IssuedLink | StaffAccount>(`users/${account.id}/${action}`, {});
      setConfirmDisable(false);
      if ('invitation' in result) setIssued(result);
      router.refresh();
    } catch (error) {
      setFailure(error instanceof ApiError ? error.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {issued && <IssuedLinkPanel issued={issued} onDone={() => setIssued(undefined)} />}
      {confirmDisable ? (
        <div
          role="group"
          aria-label={`Confirm disabling ${account.email}`}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2"
        >
          <p className="text-sm text-amber-950">
            Disable {account.email}? They are signed out at once and their open links stop working. The account and its
            history are kept, and it can be re-enabled.
          </p>
          <Button size="sm" disabled={busy} onClick={() => run('disable')}>
            Yes, disable
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmDisable(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <Button
              key={action}
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => (action === 'disable' ? setConfirmDisable(true) : run(action))}
            >
              {labels[action]}
            </Button>
          ))}
        </div>
      )}
      {failure && (
        <p role="alert" className="text-sm font-medium text-red-700">
          {failure}
        </p>
      )}
    </div>
  );
}
