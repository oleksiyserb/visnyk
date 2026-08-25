import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type AuditEntry, type AuditPage } from '../lib/api.js';
import { formatDate } from '../lib/format.js';
import { Collection } from '../components/Collection.jsx';
import { Badge, Button, Card, Cell, Row, Select, Spinner, Table } from '../components/ui.jsx';

const ACTOR_TONES = {
  user: 'accent',
  publisher: 'warning',
  installation: 'neutral',
  system: 'neutral',
} as const;

/** Anything that withdraws access or ships code deserves to stand out when scanning. */
const NOTABLE = /revoked|suspended|yanked|failed|deleted|retired/;

export function AuditPage() {
  const { t } = useTranslation();
  const [action, setAction] = useState('');

  const actions = useQuery<string[]>({
    queryKey: ['audit-actions'],
    queryFn: endpoints.auditActions,
  });

  const log = useInfiniteQuery<AuditPage>({
    queryKey: ['audit', action],
    queryFn: ({ pageParam }) =>
      endpoints.audit({
        ...(action ? { action } : {}),
        ...(pageParam ? { before: pageParam as string } : {}),
      }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });

  // `?? []` twice: an answer that is not the shape we expect must not become a row.
  const entries = log.data?.pages.flatMap((page) => page.entries ?? []) ?? [];

  return (
    <div className="flex flex-col gap-3">
      <Card
        title={t('audit.title')}
        actions={
          <div className="w-56">
            <Select value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="">{t('audit.allActions')}</option>
              {(actions.data ?? []).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
        }
      >
        <Collection query={log} empty={t('audit.empty')} isEmpty={entries.length === 0}>
          {() => (
            <Table
              widths={['15%', '20%', '18%', '12%', '15%', '20%']}
              head={[
                t('audit.when'),
                t('audit.actor'),
                t('audit.action'),
                t('audit.product'),
                t('audit.target'),
                t('audit.details'),
              ]}
            >
              {entries.map((entry) => (
                <AuditRow key={entry.id} entry={entry} />
              ))}
            </Table>
          )}
        </Collection>
      </Card>

      {log.hasNextPage ? (
        <div className="flex justify-center">
          <Button onClick={() => void log.fetchNextPage()} disabled={log.isFetchingNextPage}>
            {log.isFetchingNextPage ? <Spinner /> : null}
            {t('audit.loadMore')}
          </Button>
        </div>
      ) : null}

      <p className="text-xs text-faint">{t('audit.scopeNote')}</p>
    </div>
  );
}

/** One line of metadata, so a row with a lot of it is no taller than a row with none. */
function details(entry: AuditEntry): string {
  const pairs = Object.entries(entry.metadata ?? {}).map(([k, v]) => `${k}=${String(v)}`);
  if (entry.ip) pairs.push(entry.ip);
  return pairs.join(' ');
}

function AuditRow({ entry }: { entry: AuditEntry }) {
  const notable = NOTABLE.test(entry.action);

  return (
    <Row>
      <Cell className="truncate whitespace-nowrap text-muted">{formatDate(entry.createdAt)}</Cell>
      {/* Every cell truncates to one line: a long label used to make its row twice as tall. */}
      <Cell>
        <div className="flex items-center gap-2">
          <Badge tone={ACTOR_TONES[entry.actorType]}>{entry.actorType}</Badge>
          <span className="truncate" title={entry.actorLabel ?? undefined}>
            {entry.actorLabel ?? '—'}
          </span>
        </div>
      </Cell>
      <Cell className="truncate">
        <code
          className={notable ? 'font-mono text-xs text-danger' : 'font-mono text-xs'}
          title={entry.action}
        >
          {entry.action}
        </code>
      </Cell>
      <Cell className="truncate text-muted" title={entry.productName ?? undefined}>
        {entry.productName ?? '—'}
      </Cell>
      <Cell className="truncate">
        {entry.targetId ? (
          <code className="font-mono text-xs text-faint" title={entry.targetId}>
            {entry.targetType}:{entry.targetId.slice(0, 12)}
          </code>
        ) : (
          '—'
        )}
      </Cell>
      <Cell className="truncate" title={details(entry)}>
        <code className="font-mono text-xs text-faint">{details(entry)}</code>
      </Cell>
    </Row>
  );
}
