'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format';
import { setupLinkUrl, type IssuedLink } from '@/lib/users';

/**
 * Shows a newly issued setup or reset link once. It is not stored anywhere readable: the database
 * keeps only a hash, so if it is lost a new one must be issued.
 */
export function IssuedLinkPanel({ issued, onDone }: { issued: IssuedLink; onDone?: () => void }) {
  const [copied, setCopied] = useState(false);
  const url = setupLinkUrl(window.location.origin, issued.invitation.token);
  const who = issued.user.name ?? issued.user.email;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-4 text-sm text-emerald-950">
      <p className="font-semibold">
        {issued.invitation.purpose === 'setup' ? `Invitation link for ${who}` : `Password reset link for ${who}`}
      </p>
      <p className="mt-1">
        Send this link to {issued.user.email} yourself, for example by email or chat. It works once and expires on{' '}
        {formatDateTime(issued.invitation.expiresAt)} (24 hours). It is shown only now: if it is lost, issue a new one.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          readOnly
          value={url}
          aria-label="Link to send"
          onFocus={(e) => e.currentTarget.select()}
          className="h-9 min-w-0 flex-1 rounded-lg border border-emerald-300 bg-white px-3 font-mono text-xs text-slate-900"
        />
        <Button size="sm" onClick={copy}>
          {copied ? 'Copied' : 'Copy link'}
        </Button>
        {onDone && (
          <Button size="sm" variant="ghost" onClick={onDone}>
            Done
          </Button>
        )}
      </div>
    </div>
  );
}
