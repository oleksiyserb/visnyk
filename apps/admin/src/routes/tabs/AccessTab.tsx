import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Enrollment } from '../../lib/api.js';
import { formatDate } from '../../lib/format.js';
import { messageFor } from '../../lib/errors.js';
import { useElevation } from '../../components/Elevation.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import {
  Badge,
  Button,
  Callout,
  Card,
  Cell,
  EmptyState,
  Row,
  Spinner,
  Table,
} from '../../components/ui.jsx';

export function AccessTab({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [error, setError] = useState<string | null>(null);

  const enrollments = useQuery<Enrollment[]>({
    queryKey: ['enrollments', slug],
    queryFn: () => endpoints.enrollments(slug),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['enrollments', slug] });
  const onError = (cause: unknown) => setError(messageFor(cause, t));

  const approve = useMutation({
    mutationFn: (id: string) => endpoints.approveEnrollment(slug, id),
    onSuccess: refresh,
    onError,
  });

  const suspend = useMutation({
    mutationFn: (id: string) => endpoints.suspendEnrollment(slug, id),
    onSuccess: refresh,
    onError,
  });

  const revoke = useMutation({
    mutationFn: (id: string) => guard(() => endpoints.revokeEnrollment(slug, id)),
    onSuccess: refresh,
    onError,
  });

  const setChannel = useMutation({
    mutationFn: ({ id, channel }: { id: string; channel: 'stable' | 'beta' }) =>
      endpoints.setEnrollmentChannel(slug, id, channel),
    onSuccess: refresh,
    onError,
  });

  const pending = enrollments.data?.filter((e) => e.status === 'pending').length ?? 0;

  return (
    <Card
      title={t('product.enrollments')}
      actions={pending > 0 ? <Badge tone="warning">{t('enrollments.pendingCount', { count: pending })}</Badge> : null}
    >
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      {enrollments.isPending ? (
        <EmptyState>
          <Spinner />
        </EmptyState>
      ) : enrollments.data && enrollments.data.length > 0 ? (
        <Table
          head={[
            t('enrollments.member'),
            t('enrollments.status'),
            t('enrollments.channel'),
            t('enrollments.requested'),
            '',
          ]}
        >
          {enrollments.data.map((enrollment) => (
            <Row key={enrollment.id}>
              <Cell>
                <span className="font-medium">{enrollment.identifier}</span>
                {enrollment.email ? (
                  <span className="ml-2 text-xs text-faint">{enrollment.email}</span>
                ) : null}
              </Cell>
              <Cell>
                <StatusBadge status={enrollment.status} />
                {enrollment.revocationReason ? (
                  <span className="ml-2 text-xs text-faint">{enrollment.revocationReason}</span>
                ) : null}
              </Cell>
              <Cell>
                <StatusBadge status={enrollment.channel} />
              </Cell>
              <Cell className="text-muted">{formatDate(enrollment.createdAt)}</Cell>
              <Cell>
                <div className="flex justify-end gap-1.5">
                  {enrollment.status === 'approved' ? (
                    <Button
                      size="sm"
                      onClick={() =>
                        setChannel.mutate({
                          id: enrollment.id,
                          channel: enrollment.channel === 'beta' ? 'stable' : 'beta',
                        })
                      }
                    >
                      {enrollment.channel === 'beta'
                        ? t('enrollments.revokeBeta')
                        : t('enrollments.grantBeta')}
                    </Button>
                  ) : null}
                  {enrollment.status !== 'approved' ? (
                    <Button size="sm" variant="primary" onClick={() => approve.mutate(enrollment.id)}>
                      {t('enrollments.approve')}
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => suspend.mutate(enrollment.id)}>
                      {t('enrollments.suspend')}
                    </Button>
                  )}
                  {enrollment.status !== 'revoked' ? (
                    <Button size="sm" variant="danger" onClick={() => revoke.mutate(enrollment.id)}>
                      {t('enrollments.revoke')}
                    </Button>
                  ) : null}
                </div>
              </Cell>
            </Row>
          ))}
        </Table>
      ) : (
        <EmptyState>{t('enrollments.empty')}</EmptyState>
      )}
    </Card>
  );
}
