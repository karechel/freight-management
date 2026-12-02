import type { Metadata } from 'next';
import { AccountSetupForm } from '@/components/users/account-setup-form';
import { Card, CardBody, CardHeader } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Choose your password', referrer: 'no-referrer' };

/** Opened from a one-time invitation or password reset link. No sign-in needed. */
export default function AccountSetupPage() {
  return (
    <div className="mx-auto max-w-md pt-6">
      <Card>
        <CardHeader title="Choose your password" description="For your staff account" />
        <CardBody>
          <AccountSetupForm />
        </CardBody>
      </Card>
    </div>
  );
}
