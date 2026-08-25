import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type ReleaseDetail } from '../../lib/api.js';
import { formatBytes } from '../../lib/bytes.js';
import { Button, Spinner } from '../../components/ui.jsx';

/** The files behind one release, with a direct download for each. */
export function ArtifactList({ slug, version }: { slug: string; version: string }) {
  const { t } = useTranslation();

  const detail = useQuery<ReleaseDetail>({
    queryKey: ['release', slug, version],
    queryFn: () => endpoints.release(slug, version),
  });

  /**
   * The same box whether it is waiting or full. A short spinner that grew into a tall
   * panel moved everything below it a second time, after the reveal had already settled.
   */
  if (detail.isPending) {
    return (
      <div className="flex min-h-40 items-center justify-center bg-sunken px-3 py-3">
        <Spinner />
      </div>
    );
  }
  if (!detail.data) return null;

  const { artifacts, descriptor } = detail.data;

  return (
    <div className="flex min-h-40 flex-col gap-3 bg-sunken px-3 py-3">
      {descriptor?.notes ? (
        <div>
          <h4 className="mb-1 text-xs font-medium text-muted">{t('releases.notes')}</h4>
          <p className="text-xs whitespace-pre-wrap text-ink">{descriptor.notes}</p>
        </div>
      ) : null}

      {descriptor?.firmware && descriptor.firmware.length > 0 ? (
        <div>
          <h4 className="mb-1 text-xs font-medium text-muted">{t('releases.shipsFirmware')}</h4>
          <ul className="flex flex-wrap gap-2">
            {descriptor.firmware.map((item) => (
              <li
                key={item.productSlug}
                className="rounded-[--radius-sm] border border-line px-2 py-0.5 font-mono text-xs"
              >
                {item.productSlug}
                <span className="text-muted"> @ </span>
                <span className="text-ink">{item.version}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {artifacts.length === 0 ? (
        <p className="text-xs text-faint">{t('releases.noArtifacts')}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs tracking-wide text-faint uppercase">
              <th className="py-1 pr-3 font-medium">{t('releases.target')}</th>
              <th className="py-1 pr-3 font-medium">{t('releases.filename')}</th>
              <th className="py-1 pr-3 font-medium">{t('releases.size')}</th>
              <th className="py-1 pr-3 font-medium">{t('releases.checksum')}</th>
              <th className="py-1 pr-3 font-medium">{t('releases.downloads')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {artifacts.map((artifact) => (
              <tr key={artifact.id} className="border-t border-line">
                <td className="py-1.5 pr-3">
                  <code className="font-mono text-xs">{artifact.target}</code>
                </td>
                <td className="py-1.5 pr-3">{artifact.filename}</td>
                <td className="tabular py-1.5 pr-3 text-muted">
                  {formatBytes(artifact.sizeBytes)}
                </td>
                <td className="py-1.5 pr-3">
                  <code className="font-mono text-xs text-faint select-all" title={artifact.sha256}>
                    {artifact.sha256.slice(0, 12)}…
                  </code>
                </td>
                <td className="tabular py-1.5 pr-3 text-muted">{artifact.downloadCount}</td>
                <td className="py-1.5 text-right">
                  <Button
                    size="sm"
                    // A plain link, so the browser downloads it rather than the app buffering it.
                    onClick={() => {
                      window.location.href = endpoints.artifactDownloadUrl(slug, artifact.id);
                    }}
                  >
                    {t('releases.download')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
