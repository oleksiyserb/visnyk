import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type CurrentBuild } from '../../lib/api.js';
import { formatRelative } from '../../lib/format.js';
import { Collection } from '../../components/Collection.jsx';
import { Badge, Card, Cell, Row, Table } from '../../components/ui.jsx';

/**
 * The question the releases table cannot answer without being read down: what a person on
 * Windows would be offered right now, and whether Linux was left behind.
 */
export function CurrentBuilds({ slug }: { slug: string }) {
  const { t } = useTranslation();

  const builds = useQuery<CurrentBuild[]>({
    queryKey: ['current-builds', slug],
    queryFn: () => endpoints.currentBuilds(slug),
  });

  return (
    <Card title={t('current.title')}>
      <Collection query={builds} empty={t('current.empty')}>
        {(rows) => (
          <Table
            widths={['25%', '20%', '25%', '30%']}
            head={[
              t('releases.target'),
              t('releases.channel'),
              t('releases.version'),
              t('releases.published'),
            ]}
          >
            {rows.map((build) => (
              <Row key={`${build.target}:${build.channel}`}>
                <Cell>
                  <code className="font-mono text-xs text-muted">{build.target}</code>
                </Cell>
                <Cell>
                  <Badge tone={build.channel === 'beta' ? 'accent' : 'neutral'}>
                    {t(`status.${build.channel}`)}
                  </Badge>
                </Cell>
                <Cell>
                  <code className="font-mono text-sm font-medium">{build.version}</code>
                </Cell>
                <Cell className="text-muted">{formatRelative(build.publishedAt) ?? '—'}</Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>

      <p className="px-3 pb-3 text-xs text-faint">{t('current.hint')}</p>
    </Card>
  );
}
