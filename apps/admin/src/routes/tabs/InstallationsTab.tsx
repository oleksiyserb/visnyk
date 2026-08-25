import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Installation } from '../../lib/api.js';
import { formatRelative } from '../../lib/format.js';
import { messageFor } from '../../lib/errors.js';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { Collection } from '../../components/Collection.jsx';
import { Badge, Button, Callout, Card, Cell, Row, Table } from '../../components/ui.jsx';

export function InstallationsTab({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const installations = useQuery<Installation[]>({
    queryKey: ['installations', slug],
    queryFn: () => endpoints.installations(slug),
    refetchInterval: 30_000,
  });

  const revoke = useMutation({
    mutationFn: (id: string) => endpoints.revokeInstallation(slug, id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['installations', slug] }),
    onError: (cause) => setError(messageFor(cause, t)),
  });

  return (
    <Card title={t('product.installations')}>
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      <Collection query={installations} empty={t('installations.empty')}>
        {(rows) => (
          <Table
            widths={['18%', '16%', '12%', '12%', '14%', '14%', '14%']}
            head={[
              t('installations.member'),
              t('installations.machine'),
              t('installations.target'),
              t('installations.version'),
              t('installations.trusts'),
              t('installations.lastSeen'),
              '',
            ]}
          >
            {rows.map((installation) => (
              <Row key={installation.id}>
                <Cell className="font-medium">{installation.identifier}</Cell>
                <Cell className="text-muted">{installation.label ?? t('common.none')}</Cell>
                <Cell>
                  <code className="font-mono text-xs text-muted">
                    {installation.target ?? t('common.none')}
                  </code>
                </Cell>
                <Cell className="tabular">
                  {installation.currentVersion ?? (
                    <span className="text-faint">{t('common.none')}</span>
                  )}
                </Cell>
                <Cell>
                  {installation.trustsCurrentKey === null ? (
                    <Badge tone="warning">{t('installations.saysNothing')}</Badge>
                  ) : installation.trustsCurrentKey ? (
                    <Badge tone="success">{t('installations.trustsCurrent')}</Badge>
                  ) : (
                    <Badge tone="danger">{t('installations.trustsOlder')}</Badge>
                  )}
                </Cell>
                <Cell className="text-muted">
                  {formatRelative(installation.lastSeenAt) ?? t('installations.never')}
                </Cell>
                <Cell>
                  <div className="flex items-center justify-end gap-2">
                    <StatusBadge status={installation.status} />
                    {installation.status === 'active' ? (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => revoke.mutate(installation.id)}
                      >
                        {t('installations.revoke')}
                      </Button>
                    ) : null}
                  </div>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>

      <p className="border-t border-line px-3 py-2 text-xs text-faint">{t('installations.hint')}</p>
    </Card>
  );
}
