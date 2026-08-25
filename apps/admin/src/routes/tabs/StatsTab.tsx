import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type ProductStats, type Tally } from '../../lib/api.js';
import { Card, Cell, EmptyState, Row, Spinner, Table } from '../../components/ui.jsx';

const WINDOW_DAYS = 30;

export function StatsTab({ slug }: { slug: string }) {
  const { t } = useTranslation();

  const stats = useQuery<ProductStats>({
    queryKey: ['stats', slug],
    queryFn: () => endpoints.stats(slug),
    refetchInterval: 60_000,
  });

  if (stats.isPending || !stats.data) {
    return (
      <Card>
        <EmptyState>
          <Spinner />
        </EmptyState>
      </Card>
    );
  }

  const data = stats.data;
  const adoption =
    data.installationsReporting > 0
      ? Math.round((data.onLatest / data.installationsReporting) * 100)
      : null;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="grid grid-cols-2 divide-line md:grid-cols-4 md:divide-x">
          <Figure label={t('stats.totalDownloads')} value={data.totalDownloads} />
          <Figure
            label={t('stats.onLatest', { version: data.latestVersion ?? t('common.none') })}
            value={adoption === null ? t('common.none') : `${adoption}%`}
            hint={
              adoption === null ? undefined : `${data.onLatest} / ${data.installationsReporting}`
            }
          />
          <Figure label={t('stats.reporting')} value={data.installationsReporting} />
          <Figure
            label={t('stats.neverInstalled')}
            value={data.approvedNeverInstalled}
            tone={data.approvedNeverInstalled > 0 ? 'warning' : undefined}
          />
        </div>
      </Card>

      <Card title={t('stats.downloadsByDay', { days: WINDOW_DAYS })}>
        <DayChart days={data.downloadsByDay} empty={t('stats.noDownloads')} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('stats.byTarget')}>
          <Bars rows={data.downloadsByTarget} empty={t('stats.noDownloads')} />
        </Card>
        <Card title={t('stats.byVersion')}>
          <Bars rows={data.downloadsByVersion} empty={t('stats.noDownloads')} />
        </Card>
      </div>

      <Card title={t('stats.installedVersions')}>
        {data.installedVersions.length > 0 ? (
          <Table
            widths={['40%', '30%', '30%']}
            head={[t('installations.version'), t('product.installations'), '']}
          >
            {data.installedVersions.map((row) => (
              <Row key={row.label}>
                <Cell className="tabular font-medium">
                  {row.label}
                  {row.label === data.latestVersion ? (
                    <span className="ml-2 text-xs text-success">{t('stats.latest')}</span>
                  ) : null}
                </Cell>
                <Cell className="tabular">{row.count}</Cell>
                <Cell className="w-1/2">
                  <Meter value={row.count} of={data.installationsReporting} />
                </Cell>
              </Row>
            ))}
          </Table>
        ) : (
          <EmptyState>{t('stats.noInstallations')}</EmptyState>
        )}
      </Card>
    </div>
  );
}

function Figure({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number | string;
  hint?: string | undefined;
  tone?: 'warning' | undefined;
}) {
  return (
    <div className="border-b border-line px-3 py-4 last:border-0 md:border-b-0">
      <p className={`tabular text-xl font-semibold ${tone === 'warning' ? 'text-warning' : ''}`}>
        {value}
      </p>
      <p className="mt-0.5 text-xs text-muted">{label}</p>
      {hint ? <p className="tabular mt-0.5 text-xs text-faint">{hint}</p> : null}
    </div>
  );
}

/** A filled bar in a track. Percent of a whole, drawn rather than written. */
function Meter({ value, of }: { value: number; of: number }) {
  const share = of > 0 ? (value / of) * 100 : 0;
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-sunken">
      <span
        className="block h-full rounded-full bg-accent"
        style={{ width: `${Math.max(share, value > 0 ? 2 : 0)}%` }}
      />
    </span>
  );
}

function Bars({ rows, empty }: { rows: Tally[]; empty: string }) {
  if (rows.length === 0) return <EmptyState>{empty}</EmptyState>;
  const largest = Math.max(...rows.map((row) => row.count));

  return (
    <ul className="flex flex-col gap-2 p-3">
      {rows.map((row) => (
        <li key={row.label} className="flex items-center gap-3">
          <span className="w-32 shrink-0 truncate font-mono text-xs text-muted">{row.label}</span>
          <span className="min-w-0 flex-1">
            <Meter value={row.count} of={largest} />
          </span>
          <span className="tabular w-12 shrink-0 text-right text-xs">{row.count}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Days with no downloads come back absent, not as zero. They are filled in here: a gap in
 * a bar chart reads as missing data, and a quiet Tuesday is a fact, not a gap.
 */
function DayChart({ days, empty }: { days: { day: string; count: number }[]; empty: string }) {
  if (days.length === 0) return <EmptyState>{empty}</EmptyState>;

  const byDay = new Map(days.map((row) => [row.day, row.count]));
  const today = new Date();
  const series = Array.from({ length: WINDOW_DAYS }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (WINDOW_DAYS - 1 - index));
    const key = date.toISOString().slice(0, 10);
    return { key, count: byDay.get(key) ?? 0 };
  });

  const largest = Math.max(...series.map((point) => point.count), 1);

  return (
    <div className="flex items-end gap-px p-3" style={{ height: '7rem' }}>
      {series.map((point) => (
        <span
          key={point.key}
          title={`${point.key}: ${point.count}`}
          className="flex-1 rounded-t-[1px] bg-accent-soft"
          style={{
            height: `${(point.count / largest) * 100}%`,
            minHeight: point.count > 0 ? '2px' : '1px',
            backgroundColor: point.count > 0 ? 'var(--vk-accent)' : 'var(--vk-border)',
          }}
        />
      ))}
    </div>
  );
}
