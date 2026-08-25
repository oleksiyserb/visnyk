import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Product, type Release } from '../../lib/api.js';
import { formatDate } from '../../lib/format.js';
import { messageFor } from '../../lib/errors.js';
import { useElevation } from '../../components/Elevation.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { ArtifactList } from './ArtifactList.jsx';
import { Collection } from '../../components/Collection.jsx';
import { CurrentBuilds } from './CurrentBuilds.jsx';
import { PublishDialog } from './PublishDialog.jsx';
import {
  Button,
  Callout,
  Card,
  Cell,
  Dialog,
  Field,
  Input,
  Row,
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
  const [publishing, setPublishing] = useState(false);

  const product = useQuery<Product>({
    queryKey: ['product', slug],
    queryFn: () => endpoints.product(slug),
  });

  const prefetch = (version: string) =>
    void queryClient.prefetchQuery({
      queryKey: ['release', slug, version],
      queryFn: () => endpoints.release(slug, version),
      staleTime: 30_000,
    });

  const releases = useQuery<Release[]>({
    queryKey: ['releases', slug],
    queryFn: () => endpoints.releases(slug),
    placeholderData: (previous) => previous,
  });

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
    <div className="flex flex-col gap-4">
      <CurrentBuilds slug={slug} />

      <Card
        title={t('product.releases')}
        actions={
          product.data ? (
            <Button size="sm" variant="primary" onClick={() => setPublishing(true)}>
              {t('publish.open')}
            </Button>
          ) : null
        }
      >
        {error ? (
          <div className="p-3">
            <Callout>{error}</Callout>
          </div>
        ) : null}

        <Collection query={releases} empty={t('releases.empty')}>
          {(rows) => (
            <Table
              widths={['20%', '12%', '14%', '20%', '20%', '14%']}
              head={[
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
                  <Cell>
                    <button
                      onClick={() =>
                        setExpanded(expanded === release.version ? null : release.version)
                      }
                      /* Fetched before it is asked for, so opening it settles at one height
                         instead of animating open and then growing again. */
                      onMouseEnter={() => prefetch(release.version)}
                      onFocus={() => prefetch(release.version)}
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
                        <td colSpan={6} className="p-0">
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

      {product.data ? (
        <PublishDialog
          slug={slug}
          product={product.data}
          open={publishing}
          onClose={() => setPublishing(false)}
        />
      ) : null}
    </div>
  );
}
