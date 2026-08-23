import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Component, type Release } from '../../lib/api.js';
import { formatDate } from '../../lib/format.js';
import { messageFor } from '../../lib/errors.js';
import { useElevation } from '../../components/Elevation.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { ArtifactList } from './ArtifactList.jsx';
import { Collection } from '../../components/Collection.jsx';
import {
  Button,
  Callout,
  Card,
  Cell,
  Dialog,
  Field,
  Input,
  Row,
  Select,
  Spinner,
  Table,
} from '../../components/ui.jsx';

export function ReleasesTab({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [yanking, setYanking] = useState<Release | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [component, setComponent] = useState('');

  const components = useQuery<Component[]>({
    queryKey: ['components', slug],
    queryFn: () => endpoints.components(slug),
  });

  const releases = useQuery<Release[]>({
    queryKey: ['releases', slug, component],
    queryFn: () => endpoints.releases(slug, component || undefined),
    placeholderData: (previous) => previous,
  });

  // One Component is the ordinary case, and a picker offering a single choice is noise.
  const manyComponents = (components.data?.length ?? 0) > 1;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['releases', slug] });

  const yank = useMutation({
    mutationFn: (release: Release) =>
      guard(() => endpoints.yankRelease(slug, release.version, reason || undefined)),
    onSuccess: async () => {
      await refresh();
      setYanking(null);
      setReason('');
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const unyank = useMutation({
    mutationFn: (release: Release) => guard(() => endpoints.unyankRelease(slug, release.version)),
    onSuccess: refresh,
    onError: (cause) => setError(messageFor(cause, t)),
  });

  return (
    <Card title={t('product.releases')}>
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      {manyComponents ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <Select
            value={component}
            aria-label={t('releases.component')}
            onChange={(e) => setComponent(e.target.value)}
            className="w-auto"
          >
            <option value="">{t('releases.allComponents')}</option>
            {components.data?.map((item) => (
              <option key={item.id} value={item.name}>
                {item.label ?? item.name}
              </option>
            ))}
          </Select>
          <span className="text-xs text-faint">{t('releases.componentHint')}</span>
        </div>
      ) : null}

      <Collection query={releases} empty={t('releases.empty')}>
        {(rows) => (
          <Table
            head={[
              ...(manyComponents ? [t('releases.component')] : []),
              t('releases.version'),
              t('releases.channel'),
              t('releases.status'),
              t('releases.signedBy'),
              t('releases.published'),
              '',
            ]}
          >
            {rows.flatMap((release) => [
              <Row key={release.id}>
                {manyComponents ? (
                  <Cell>
                    <code className="font-mono text-xs text-muted">{release.component}</code>
                  </Cell>
                ) : null}
                <Cell>
                  <button
                    onClick={() =>
                      setExpanded(expanded === release.version ? null : release.version)
                    }
                    aria-expanded={expanded === release.version}
                    className="vk-disclosure text-sm"
                    title={t('releases.expand')}
                  >
                    {release.version}
                  </button>
                </Cell>
                <Cell>
                  <StatusBadge status={release.channel} />
                </Cell>
                <Cell>
                  <StatusBadge status={release.status} />
                  {release.yankReason ? (
                    <span className="ml-2 text-xs text-faint">{release.yankReason}</span>
                  ) : null}
                </Cell>
                <Cell>
                  <code className="font-mono text-xs text-muted">{release.keyId}</code>
                </Cell>
                <Cell className="text-muted">
                  {formatDate(release.publishedAt) ?? t('common.none')}
                </Cell>
                <Cell className="text-right">
                  {release.status === 'yanked' ? (
                    <Button size="sm" onClick={() => unyank.mutate(release)}>
                      {t('releases.unyank')}
                    </Button>
                  ) : (
                    <Button size="sm" variant="danger" onClick={() => setYanking(release)}>
                      {t('releases.yank')}
                    </Button>
                  )}
                </Cell>
              </Row>,
              ...(expanded === release.version
                ? [
                    <tr key={`${release.id}-files`} className="border-b border-line">
                      <td colSpan={manyComponents ? 7 : 6} className="p-0">
                        <div className="vk-reveal">
                          <div>
                            <ArtifactList slug={slug} version={release.version} />
                          </div>
                        </div>
                      </td>
                    </tr>,
                  ]
                : []),
            ])}
          </Table>
        )}
      </Collection>

      <Dialog
        open={yanking !== null}
        title={t('releases.yankTitle', { version: yanking?.version ?? '' })}
        onClose={() => setYanking(null)}
      >
        <div className="flex flex-col gap-3">
          <p className="text-xs text-muted">{t('releases.yankHelp')}</p>
          <Field label={t('releases.reason')} htmlFor="yank-reason">
            <Input id="yank-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setYanking(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={yank.isPending}
              onClick={() => yanking && yank.mutate(yanking)}
            >
              {yank.isPending ? <Spinner /> : null}
              {t('releases.yank')}
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}
