import { Badge } from '@/components/ui/badge';
import { partnerState, type Partner } from '@/lib/partners';

export function PartnerStateBadge({ partner }: { partner: Pick<Partner, 'archivedAt' | 'deactivatedAt'> }) {
  const state = partnerState(partner);
  if (state === 'archived') return <Badge tone="neutral">Archived</Badge>;
  if (state === 'deactivated') {
    return (
      <Badge tone="warning" dot>
        Deactivated
      </Badge>
    );
  }
  return (
    <Badge tone="success" dot>
      Active
    </Badge>
  );
}
