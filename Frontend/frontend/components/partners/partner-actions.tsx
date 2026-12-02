'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError, backend } from '@/lib/api/browser';
import type { PartnerState } from '@/lib/partners';

type Action = 'deactivate' | 'reactivate' | 'archive' | 'restore';

const confirmText: Record<Action, (name: string) => string> = {
  deactivate: (name) =>
    `Deactivate ${name}? Existing jobs keep it, but it cannot be chosen for new quotations, bookings or shipments.`,
  reactivate: (name) => `Reactivate ${name}? It can be chosen for new work again.`,
  archive: (name) =>
    `Archive ${name}? It is hidden from everyday lists and cannot be changed until an administrator restores it. Nothing is deleted.`,
  restore: (name) => `Restore ${name}? It returns to the lists and can be chosen for new work again.`,
};

const buttonText: Record<Action, string> = {
  deactivate: 'Deactivate',
  reactivate: 'Reactivate',
  archive: 'Archive',
  restore: 'Restore',
};

/**
 * Deactivate (allowed with ongoing work), reactivate, archive (refused while work or money is
 * outstanding; the refusal lists the records) and restore (administrators only). Phase 4A.
 */
export function PartnerActions({
  id,
  name,
  state,
  canManage,
  canRestore,
}: {
  id: number;
  name: string;
  state: PartnerState;
  canManage: boolean;
  canRestore: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState<Action>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [blockers, setBlockers] = useState<string[]>([]);

  const available: Action[] =
    state === 'archived'
      ? canRestore
        ? ['restore']
        : []
      : canManage
        ? [state === 'deactivated' ? 'reactivate' : 'deactivate', 'archive']
        : [];
  if (available.length === 0) return null;

  async function run(action: Action) {
    setBusy(true);
    setFailure(undefined);
    setBlockers([]);
    try {
      await backend.post(`parties/${id}/${action}`, {});
      setConfirming(undefined);
      router.refresh();
    } catch (error) {
      setFailure(error instanceof ApiError ? error.message : 'That did not work. Try again.');
      setBlockers(error instanceof ApiError ? error.details.flatMap((d) => d.messages) : []);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="-mt-3 flex w-full flex-col gap-2">
      {!confirming && (
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {available.map((action) => (
            <Button key={action} variant="secondary" size="sm" onClick={() => setConfirming(action)}>
              {buttonText[action]}
            </Button>
          ))}
        </div>
      )}
      {confirming && (
        <div
          role="group"
          aria-label={`Confirm: ${buttonText[confirming]} ${name}`}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2"
        >
          <p className="text-sm text-amber-950">{confirmText[confirming](name)}</p>
          <Button size="sm" disabled={busy} onClick={() => run(confirming)}>
            Yes, {buttonText[confirming].toLowerCase()}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setConfirming(undefined);
              setFailure(undefined);
              setBlockers([]);
            }}
          >
            Cancel
          </Button>
        </div>
      )}
      {failure && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <p className="font-medium">{failure}</p>
          {blockers.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {blockers.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
