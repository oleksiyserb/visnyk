import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type RotationReadiness, type UserPage } from '../lib/api.js';
import { formatRelative } from '../lib/format.js';
import { Collection, QueryError } from '../components/Collection.jsx';
import { Badge, Callout, Card, Cell, EmptyState, Row, Spinner, Table } from '../components/ui.jsx';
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
  if (state.isError || !state.data) {
    return (
      <Card>
        <QueryError error={state.error} onRetry={state.refetch} />
      </Card>
    );
  }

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
            <dt className="w-28 shrink-0 text-xs font-medium text-muted">{t('rotation.keyId')}</dt>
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
          <p className="border-b border-line px-3 py-2 text-xs text-faint">
            {t('rotation.blockersHint')}
          </p>
          <Table
            widths={['46%', '18%', '18%', '18%']}
            head={[t('products.name'), t('rotation.stale'), t('rotation.unknown'), '']}
          >
            {data.blockers.map((blocker) => (
              <Row key={blocker.productSlug}>
                <Cell className="font-medium">{blocker.product}</Cell>
                <Cell className="tabular">
                  {blocker.stale > 0 ? (
                    <Badge tone="danger">{blocker.stale}</Badge>
                  ) : (
                    <span className="text-faint">{t('common.none')}</span>
                  )}
                </Cell>
                <Cell className="tabular">
                  {blocker.unknown > 0 ? (
                    <Badge tone="warning">{blocker.unknown}</Badge>
                  ) : (
                    <span className="text-faint">{t('common.none')}</span>
                  )}
                </Cell>
                <Cell className="text-right">
                  <Link
                    to="/products/$slug"
                    params={{ slug: blocker.productSlug }}
                    search={{ tab: 'installations' }}
                    className="text-sm text-accent hover:underline"
                  >
                    {t('rotation.inspect')}
                  </Link>
                </Cell>
              </Row>
            ))}
          </Table>
        </Card>
      ) : null}

      <p className="text-xs text-faint">{t('rotation.procedure')}</p>

      <ServerAdmins />

      <NotificationsCard />
    </div>
  );
}

/** Who administers the instance is a server-level fact; who installs what is not. */
function ServerAdmins() {
  const { t } = useTranslation();
  // Everybody holding a role, not everybody with an account: a plain member reaches
  // Visnyk through the software they were given and never appears here.
  const holders = useQuery<UserPage>({
    queryKey: ['users', 'role-holders'],
    queryFn: () => endpoints.users({ role: 'any' }),
  });
  const rows = holders.data?.users ?? [];

  return (
    <Card title={t('rotation.admins')}>
      <Collection query={holders} empty={t('rotation.noAdmins')} isEmpty={rows.length === 0}>
        {() => (
          <Table
            widths={['34%', '24%', '22%', '20%']}
            head={[t('users.user'), t('users.role'), t('users.lastLogin'), '']}
          >
            {rows.map((person) => (
              <Row key={person.id}>
                <Cell>
                  <span className="font-medium">{person.identifier}</span>
                  {person.email ? (
                    <span className="ml-2 text-xs text-faint">{person.email}</span>
                  ) : null}
                </Cell>
                <Cell>
                  <div className="flex flex-wrap gap-1.5">
                    {person.isServerAdmin ? (
                      <Badge tone="accent">{t('users.serverAdmin')}</Badge>
                    ) : null}
                    {person.adminOfCount > 0 ? (
                      <Badge>{t('users.productAdmin', { count: person.adminOfCount })}</Badge>
                    ) : null}
                  </div>
                </Cell>
                <Cell className="text-muted">
                  {formatRelative(person.lastLoginAt) ?? t('users.never')}
                </Cell>
                <Cell className="text-right">
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {person.status === 'suspended' ? (
                      <Badge tone="danger">{t('status.suspended')}</Badge>
                    ) : null}
                    {person.totpEnrolled ? null : <Badge tone="warning">{t('users.noTotp')}</Badge>}
                  </div>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>

      <p className="border-t border-line px-3 py-2 text-xs text-faint">
        {t('rotation.adminsHint')}
      </p>
    </Card>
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
    value === 0 && tone !== 'success'
      ? 'text-faint'
      : `text-${tone === 'success' ? 'success' : tone}`;
  return (
    <div className="px-3 py-4 text-center">
      <p className={`tabular text-xl font-semibold ${colour}`}>{value}</p>
      <p className="mt-0.5 text-xs text-muted">{label}</p>
    </div>
  );
}
