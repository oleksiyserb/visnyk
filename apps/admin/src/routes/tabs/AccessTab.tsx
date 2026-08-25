import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Enrollment, type EnrollmentFilter } from '../../lib/api.js';
import { formatDate } from '../../lib/format.js';
import { messageFor } from '../../lib/errors.js';
import { useDebounced } from '../../lib/useDebounced.js';
import { useElevation } from '../../components/Elevation.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { Collection } from '../../components/Collection.jsx';
import {
  Button,
  Callout,
  Card,
  Cell,
  Input,
  MoreActions,
  Row,
  Select,
  Table,
} from '../../components/ui.jsx';

export function AccessTab({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [access, setAccess] = useState<NonNullable<EnrollmentFilter['access']>>('');
  const [status, setStatus] = useState<NonNullable<EnrollmentFilter['status']>>('');
  const [channel, setChannelFilter] = useState<NonNullable<EnrollmentFilter['channel']>>('');
  const [target, setTarget] = useState('');
  const q = useDebounced(search);
  const filter: EnrollmentFilter = { q, access, status, channel, target };

  const enrollments = useQuery<Enrollment[]>({
    queryKey: ['enrollments', slug, q, access, status, channel, target],
    queryFn: () => endpoints.enrollments(slug, filter),
    placeholderData: (previous) => previous,
  });

  // Only the platforms somebody is actually running, so the filter offers nothing empty.
  const targets = useQuery<string[]>({
    queryKey: ['enrollment-targets', slug],
    queryFn: () => endpoints.enrollmentTargets(slug),
  });

  // The count is asked of the server unfiltered, so narrowing the list cannot hide it.
  const waiting = useQuery<Enrollment[]>({
    queryKey: ['enrollments', slug, 'pending-count'],
    queryFn: () => endpoints.enrollments(slug, { status: 'pending' }),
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

  const pending = waiting.data?.length ?? 0;
  const filtered = Boolean(q || access || status || channel || target);

  const clear = () => {
    setSearch('');
    setAccess('');
    setStatus('');
    setChannelFilter('');
    setTarget('');
  };

  return (
    <Card
      title={t('product.enrollments')}
      actions={
        pending > 0 ? (
          <Button
            size="sm"
            variant={status === 'pending' ? 'primary' : 'default'}
            onClick={() => setStatus(status === 'pending' ? '' : 'pending')}
          >
            {t('enrollments.pendingCount', { count: pending })}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('enrollments.search')}
          aria-label={t('enrollments.search')}
          className="w-auto min-w-56 flex-1"
        />
        <Select
          value={access}
          aria-label={t('enrollments.access')}
          onChange={(e) => setAccess(e.target.value as typeof access)}
          className="w-auto"
        >
          <option value="">{t('enrollments.accessAny')}</option>
          <option value="granted">{t('enrollments.accessGranted')}</option>
          <option value="denied">{t('enrollments.accessDenied')}</option>
        </Select>
        <Select
          value={status}
          aria-label={t('enrollments.status')}
          onChange={(e) => setStatus(e.target.value as typeof status)}
          className="w-auto"
        >
          <option value="">{t('enrollments.statusAny')}</option>
          <option value="pending">{t('status.pending')}</option>
          <option value="approved">{t('status.approved')}</option>
          <option value="suspended">{t('status.suspended')}</option>
          <option value="revoked">{t('status.revoked')}</option>
        </Select>
        <Select
          value={channel}
          aria-label={t('enrollments.channel')}
          onChange={(e) => setChannelFilter(e.target.value as typeof channel)}
          className="w-auto"
        >
          <option value="">{t('enrollments.channelAny')}</option>
          <option value="stable">{t('status.stable')}</option>
          <option value="beta">{t('status.beta')}</option>
        </Select>
        {targets.data && targets.data.length > 1 ? (
          <Select
            value={target}
            aria-label={t('enrollments.target')}
            onChange={(e) => setTarget(e.target.value)}
            className="w-auto"
          >
            <option value="">{t('enrollments.targetAny')}</option>
            {targets.data.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        ) : null}
        <span className="tabular text-xs text-faint">
          {t('enrollments.shown', { count: enrollments.data?.length ?? 0 })}
        </span>
        {filtered ? (
          <Button size="sm" variant="ghost" onClick={clear}>
            {t('enrollments.clear')}
          </Button>
        ) : null}
      </div>

      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      <Collection
        query={enrollments}
        empty={filtered ? t('enrollments.noMatches') : t('enrollments.empty')}
      >
        {(rows) => (
          <Table
            widths={['30%', '14%', '14%', '18%', '24%']}
            head={[
              t('enrollments.member'),
              t('enrollments.status'),
              t('enrollments.channel'),
              t('enrollments.requested'),
              '',
            ]}
          >
            {rows.map((enrollment) => (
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
                    {enrollment.status !== 'approved' ? (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => approve.mutate(enrollment.id)}
                      >
                        {t('enrollments.approve')}
                      </Button>
                    ) : null}
                    {enrollment.status !== 'revoked' ? (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => revoke.mutate(enrollment.id)}
                      >
                        {t('enrollments.revoke')}
                      </Button>
                    ) : null}
                    {enrollment.status === 'approved' ? (
                      <MoreActions label={t('common.more')}>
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
                        <Button size="sm" onClick={() => suspend.mutate(enrollment.id)}>
                          {t('enrollments.suspend')}
                        </Button>
                      </MoreActions>
                    ) : null}
                  </div>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>
    </Card>
  );
}
