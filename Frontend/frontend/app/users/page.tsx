import type { Metadata } from 'next';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, Td, Th } from '@/components/ui/table';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import { formatDateTime } from '@/lib/format';
import {
  displayName,
  roleSummaries,
  userStatusMeta,
  USERS_MANAGE,
  type StaffAccount,
  type StaffRoleOption,
} from '@/lib/users';

export const metadata: Metadata = { title: 'Users & permissions' };

const principles = [
  'Every request is checked on the backend against the signed-in person’s roles. Hiding a button protects nothing.',
  'Each person has their own account; shared logins are not allowed, so the audit log shows who did what.',
  'New staff choose their own password from a one-time link that expires after 24 hours. Nobody else ever knows it.',
  'Accounts of people who leave are disabled, not deleted, so their past actions stay attributable.',
  'Only an administrator gives or removes the Administrator role. Nobody changes their own roles.',
];

function LinkState({ account }: { account: StaffAccount }) {
  if (account.status !== 'invited') {
    return account.lastLoginAt ? (
      <>{formatDateTime(account.lastLoginAt)}</>
    ) : (
      <span className="text-slate-500">Never signed in</span>
    );
  }
  if (account.pendingLink) {
    return <span className="text-slate-600">Invitation open until {formatDateTime(account.pendingLink.expiresAt)}</span>;
  }
  return <span className="font-medium text-amber-800">Invitation expired: send a new link</span>;
}

export default async function UsersPage() {
  const returnTo = '/users';
  const user = await getCurrentUser(returnTo);
  const canManage = user.ok && user.data.permissions.includes(USERS_MANAGE);
  if (!canManage) {
    return (
      <>
        <PageHeader title="Users & permissions" />
        <Card>
          <ErrorState
            title={user.ok ? 'You do not have access to staff accounts' : 'This page could not be loaded'}
            description={user.ok ? 'Administrators and management manage staff accounts.' : user.message}
          />
        </Card>
      </>
    );
  }
  const [accounts, roles] = await Promise.all([
    serverGet<{ items: StaffAccount[]; total: number }>('users', returnTo),
    serverGet<StaffRoleOption[]>('users/roles', returnTo),
  ]);
  const roleName = (code: string) => (roles.ok ? roles.data.find((r) => r.code === code)?.name : undefined) ?? code;

  return (
    <>
      <PageHeader title="Users & permissions" description="Staff accounts and the roles that decide what each person can do.">
        <ButtonLink href="/users/new">Invite a staff member</ButtonLink>
      </PageHeader>
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader
            title="Staff accounts"
            description={accounts.ok ? `${accounts.data.total} account${accounts.data.total === 1 ? '' : 's'}` : undefined}
          />
          {!accounts.ok ? (
            <ErrorState title="Staff accounts could not be loaded" description={accounts.message} />
          ) : accounts.data.items.length === 0 ? (
            <EmptyState title="No staff accounts" />
          ) : (
            <Table caption="Staff accounts">
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Roles</Th>
                  <Th>Status</Th>
                  <Th>Last sign-in or invitation</Th>
                </tr>
              </thead>
              <tbody>
                {accounts.data.items.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <Td>
                      <Link
                        href={`/users/${a.id}`}
                        className="rounded font-medium text-blue-700 hover:text-blue-900 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                      >
                        {displayName(a)}
                      </Link>
                      <p className="text-xs break-all text-slate-500">{a.email}</p>
                    </Td>
                    <Td>{a.roles.map(roleName).join(', ') || <span className="text-slate-500">None</span>}</Td>
                    <Td>
                      <Badge tone={userStatusMeta[a.status].tone} dot>
                        {userStatusMeta[a.status].label}
                      </Badge>
                    </Td>
                    <Td>
                      <LinkState account={a} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        {roles.ok && (
          <Card>
            <CardHeader title="Roles" description="What each role is for. Permissions are checked by the backend." />
            <ul className="grid grid-cols-1 gap-px bg-slate-100 sm:grid-cols-2 xl:grid-cols-3">
              {roles.data.map((role) => (
                <li key={role.code} className="bg-white px-4 py-4 sm:px-5">
                  <p className="text-sm font-semibold text-slate-900">{role.name}</p>
                  <p className="mt-1 text-sm text-slate-600">{roleSummaries[role.code] ?? ''}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card>
          <CardHeader title="How access works" />
          <CardBody>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
              {principles.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
