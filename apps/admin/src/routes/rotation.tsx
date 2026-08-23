import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type RotationReadiness } from '../lib/api.js';
import { formatRelative } from '../lib/format.js';
import {
  Badge,
  Callout,
  Card,
  Cell,
  EmptyState,
  Row,
  Spinner,
  Table,
} from '../components/ui.jsx';
import { NotificationsCard } from './NotificationsCard.jsx';

export function RotationPage() {
  const { t } = useTranslation();

  const state = useQuery<RotationReadiness>({
    queryKey: ['rotation'],
    queryFn: endpoints.rotation,
    refetchInterval: 60_000,
  });

  if (state.isPending) {
    return (
      <Card>
        <EmptyState>
          <Spinner />
        </EmptyState>
      </Card>
    );
  }
  if (!state.data) return null;

  const data = state.data;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold tracking-tight">{t('rotation.pageTitle')}</h1>

      <Callout tone={data.safeToRotate ? 'success' : 'warning'}>
        {data.total === 0
          ? t('rotation.noInstallations')
          : data.safeToRotate
            ? t('rotation.safe', { count: data.total })
            : t('rotation.notSafe', { count: data.stale + data.unknown })}
      </Callout>

      <Card title={t('rotation.currentKey')}>
        <dl className="divide-y divide-line">
          <div className="flex items-baseline gap-3 px-3 py-2">
            <dt className="w-28 shrink-0 text-xs font-medium text-muted">
              {t('rotation.keyId')}
            </dt>
            <dd>
              <code className="font-mono text-xs select-all">{data.activeKeyId}</code>
            </dd>
          </div>
          <div className="flex items-baseline gap-3 px-3 py-2">
            <dt className="w-28 shrink-0 text-xs font-medium text-muted">
              {t('rotation.publicKey')}
            </dt>
            <dd>
              <code className="font-mono text-xs break-all select-all">{data.activePublicKey}</code>
            </dd>
          </div>
        </dl>
      </Card>

      <Card title={t('rotation.fleet')}>
        <div className="grid grid-cols-3 divide-x divide-line">
          <Figure label={t('rotation.ready')} value={data.ready} tone="success" />
          <Figure label={t('rotation.stale')} value={data.stale} tone="danger" />
          <Figure label={t('rotation.unknown')} value={data.unknown} tone="warning" />
        </div>
      </Card>

      {data.blockers.length > 0 ? (
        <Card title={t('rotation.blockers')}>
          <Table
            head={[
              t('installations.member'),
              t('installations.machine'),
              t('products.title'),
              t('installations.version'),
              t('rotation.trusts'),
              t('installations.lastSeen'),
            ]}
          >
            {data.blockers.map((blocker) => (
              <Row key={blocker.installationId}>
                <Cell className="font-medium">{blocker.member}</Cell>
                <Cell className="text-muted">{blocker.label ?? t('common.none')}</Cell>
                <Cell className="text-muted">{blocker.product}</Cell>
                <Cell className="tabular">{blocker.currentVersion ?? t('common.none')}</Cell>
                <Cell>
                  {blocker.trustedServerKeys === null ? (
                    <Badge tone="warning">{t('rotation.saysNothing')}</Badge>
                  ) : (
                    <code className="font-mono text-xs text-muted">
                      {blocker.trustedServerKeys.join(', ')}
                    </code>
                  )}
                </Cell>
                <Cell className="text-muted">
                  {formatRelative(blocker.lastSeenAt) ?? t('installations.never')}
                </Cell>
              </Row>
            ))}
          </Table>
        </Card>
      ) : null}

      <p className="text-xs text-faint">{t('rotation.procedure')}</p>

      <NotificationsCard />
    </div>
  );
}

function Figure({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'success' | 'danger' | 'warning';
}) {
  const colour =
    value === 0 && tone !== 'success' ? 'text-faint' : `text-${tone === 'success' ? 'success' : tone}`;
  return (
    <div className="px-3 py-4 text-center">
      <p className={`tabular text-xl font-semibold ${colour}`}>{value}</p>
      <p className="mt-0.5 text-xs text-muted">{label}</p>
    </div>
  );
}
