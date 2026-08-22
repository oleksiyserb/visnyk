import { useTranslation } from 'react-i18next';
import { Badge } from './ui.jsx';

const TONES = {
  approved: 'success',
  active: 'success',
  published: 'success',
  pending: 'warning',
  draft: 'warning',
  suspended: 'warning',
  revoked: 'danger',
  yanked: 'danger',
  beta: 'accent',
  stable: 'neutral',
} as const;

export function StatusBadge({ status }: { status: keyof typeof TONES }) {
  const { t } = useTranslation();
  return <Badge tone={TONES[status]}>{t(`status.${status}`)}</Badge>;
}
