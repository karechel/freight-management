import type { Metadata } from 'next';
import { UserForm } from '@/components/users/user-form';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState } from '@/components/ui/states';
import { getCurrentUser, serverGet } from '@/lib/api/server';
import { USERS_MANAGE, type StaffRoleOption } from '@/lib/users';

export const metadata: Metadata = { title: 'Invite a staff member' };

export default async function NewUserPage() {
  const returnTo = '/users/new';
  const back = { href: '/users', label: 'Users & permissions' };
  const user = await getCurrentUser(returnTo);
  if (!user.ok || !user.data.permissions.includes(USERS_MANAGE)) {
    return (
      <>
        <PageHeader title="Invite a staff member" back={back} />
        <Card>
          <ErrorState
            title={user.ok ? 'You cannot create staff accounts' : 'This page could not be loaded'}
            description={user.ok ? 'Administrators and management manage staff accounts.' : user.message}
          />
        </Card>
      </>
    );
  }
  const roles = await serverGet<StaffRoleOption[]>('users/roles', returnTo);
  if (!roles.ok) {
    return (
      <>
        <PageHeader title="Invite a staff member" back={back} />
        <Card>
          <ErrorState title="This page could not be loaded" description={roles.message} />
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title="Invite a staff member"
        description="The account starts as invited. You get a one-time link to send them; they choose their own password with it within 24 hours."
        back={back}
      />
      <UserForm roleOptions={roles.data} actor={{ id: user.data.id, roles: user.data.roles }} />
    </>
  );
}
