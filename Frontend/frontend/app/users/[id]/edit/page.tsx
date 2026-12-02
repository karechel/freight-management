import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { UserForm } from '@/components/users/user-form';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState } from '@/components/ui/states';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import { isLiveCustomerId } from '@/lib/customers';
import { canChangeAccount, displayName, USERS_MANAGE, type StaffAccount, type StaffRoleOption } from '@/lib/users';

export const metadata: Metadata = { title: 'Edit staff account' };

export default async function EditUserPage({ params }: PageProps<'/users/[id]/edit'>) {
  const { id } = await params;
  if (!isLiveCustomerId(id)) notFound();
  const returnTo = `/users/${id}/edit`;
  const user = await getCurrentUser(returnTo);
  const [account, roles] = await Promise.all([
    serverGet<StaffAccount>(`users/${id}`, returnTo),
    serverGet<StaffRoleOption[]>('users/roles', returnTo),
  ]);
  if (!account.ok && account.status === 404) notFound();
  const back = { href: `/users/${id}`, label: account.ok ? displayName(account.data) : 'Staff account' };

  let problem: string | undefined;
  if (!user.ok || !user.data.permissions.includes(USERS_MANAGE)) problem = 'You cannot edit staff accounts';
  else if (!account.ok || !roles.ok) problem = 'This account could not be loaded';
  else if (!canChangeAccount(user.data, account.data)) problem = 'Only an administrator can change this account';
  else if (account.data.status === 'disabled') problem = 'Re-enable this account before changing it';

  if (problem || !user.ok || !account.ok || !roles.ok) {
    return (
      <>
        <PageHeader title="Edit staff account" back={back} />
        <Card>
          <ErrorState title={problem ?? 'This page could not be loaded'} />
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader title={`Edit ${displayName(account.data)}`} back={back} />
      <UserForm account={account.data} roleOptions={roles.data} actor={{ id: user.data.id, roles: user.data.roles }} />
    </>
  );
}
