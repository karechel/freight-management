import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { UserActions } from '@/components/users/user-actions';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DetailList } from '@/components/ui/detail-list';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState, PendingNotice } from '@/components/ui/states';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import { isLiveCustomerId } from '@/lib/customers';
import { formatDateTime } from '@/lib/format';
import {
  canChangeAccount,
  displayName,
  userStatusMeta,
  USERS_MANAGE,
  type StaffAccount,
  type StaffRoleOption,
} from '@/lib/users';

export const metadata: Metadata = { title: 'Staff account' };

export default async function UserPage({ params }: PageProps<'/users/[id]'>) {
  const { id } = await params;
  if (!isLiveCustomerId(id)) notFound();
  const returnTo = `/users/${id}`;
  const back = { href: '/users', label: 'Users & permissions' };
  const user = await getCurrentUser(returnTo);
  if (!user.ok || !user.data.permissions.includes(USERS_MANAGE)) {
    return (
      <>
        <PageHeader title="Staff account" back={back} />
        <Card>
          <ErrorState
            title={user.ok ? 'You do not have access to staff accounts' : 'This page could not be loaded'}
            description={user.ok ? 'Administrators and management manage staff accounts.' : user.message}
          />
        </Card>
      </>
    );
  }
  const [account, roles] = await Promise.all([
    serverGet<StaffAccount>(`users/${id}`, returnTo),
    serverGet<StaffRoleOption[]>('users/roles', returnTo),
  ]);
  if (!account.ok) {
    if (account.status === 404) notFound();
    return (
      <>
        <PageHeader title="Staff account" back={back} />
        <Card>
          <ErrorState title="This account could not be loaded" description={account.message} />
        </Card>
      </>
    );
  }
  const a = account.data;
  const isSelf = a.id === user.data.id;
  const canChange = canChangeAccount(user.data, a);
  const roleName = (code: string) => (roles.ok ? roles.data.find((r) => r.code === code)?.name : undefined) ?? code;

  return (
    <>
      <PageHeader title={displayName(a)} description={a.email} back={back}>
        <Badge tone={userStatusMeta[a.status].tone} dot>
          {userStatusMeta[a.status].label}
        </Badge>
        {canChange && a.status !== 'disabled' && (
          <ButtonLink href={`/users/${a.id}/edit`} variant="secondary" size="sm">
            Edit
          </ButtonLink>
        )}
      </PageHeader>
      <div className="flex flex-col gap-6">
        {a.status === 'invited' && (
          <PendingNotice
            title={a.pendingLink ? 'Waiting for this person to set a password' : 'The invitation link has expired'}
          >
            {a.pendingLink
              ? `Their invitation link works until ${formatDateTime(a.pendingLink.expiresAt)}. If it was lost, send a new one; the old link then stops working.`
              : 'They cannot sign in until they set a password. Send a new invitation link.'}
          </PendingNotice>
        )}
        {a.status === 'disabled' && (
          <PendingNotice title="This account is disabled">
            The person cannot sign in and their links do not work. Their history is kept. Re-enable the account to let them
            back in.
          </PendingNotice>
        )}
        {!canChange && (
          <PendingNotice title="Administrator account">Only an administrator can change an administrator’s account.</PendingNotice>
        )}
        <Card>
          <CardHeader title="Account" />
          <CardBody>
            <DetailList
              columns={3}
              items={[
                { label: 'Roles', value: a.roles.map(roleName).join(', ') || 'None' },
                { label: 'Last sign-in', value: a.lastLoginAt ? formatDateTime(a.lastLoginAt) : 'Never' },
                { label: 'Created', value: formatDateTime(a.createdAt) },
              ]}
            />
          </CardBody>
        </Card>
        {canChange && (
          <Card>
            <CardHeader
              title="Access"
              description={
                isSelf
                  ? 'This is your account. You can reset your password here, but not change your roles or disable yourself.'
                  : 'Links are shown once, for you to send. They work once and expire after 24 hours.'
              }
            />
            <CardBody>
              <UserActions account={a} isSelf={isSelf} />
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
}
