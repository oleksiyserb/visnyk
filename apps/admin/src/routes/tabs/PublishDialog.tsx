import { useState, type ChangeEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Product, type SignedRelease } from '../../lib/api.js';
import { messageFor } from '../../lib/errors.js';
import { Button, Callout, Dialog, Field, Input, Spinner } from '../../components/ui.jsx';

/** 5 MB, so a dropped connection costs one chunk rather than the whole firmware. */
const CHUNK_BYTES = 5 * 1024 * 1024;

async function sha256Of(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Exported so the wire contract is testable: a file that is a signed release but names no
 * platform used to be reported as not being one, which is both untrue and no help.
 */
export type ReleaseProblem = 'not-a-release' | 'no-platforms';

export function parseRelease(text: string): SignedRelease {
  const parsed: unknown = JSON.parse(text);
  const release = parsed as SignedRelease;

  if (!release?.descriptor || !release.signature || !release.keyId) {
    throw new Error('not-a-release' satisfies ReleaseProblem);
  }
  // A release nobody can install is not a release. The server refuses it too, and so does
  // the signer -- this is the one place a person finds out why.
  if (!release.descriptor.artifacts?.length) {
    throw new Error('no-platforms' satisfies ReleaseProblem);
  }
  return release;
}

/**
 * Uploads a build somebody produced on a bench rather than in CI. The descriptor is signed
 * **locally** and arrives already signed: the key that signs releases never touches this
 * server, and a page this server serves is this server. See ADR-0002.
 */
export function PublishDialog({
  slug,
  product,
  open,
  onClose,
}: {
  slug: string;
  product: Product;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [release, setRelease] = useState<SignedRelease | null>(null);
  const [files, setFiles] = useState<Record<string, File>>({});
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setRelease(null);
    setFiles({});
    setProgress(null);
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const readRelease = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const parsed = parseRelease(await file.text());
      if (parsed.descriptor.productSlug !== slug) {
        setError(t('publish.wrongProduct', { slug: parsed.descriptor.productSlug }));
        return;
      }
      setRelease(parsed);
      setFiles({});
    } catch (cause) {
      const problem = cause instanceof Error ? cause.message : '';
      setError(t(problem === 'no-platforms' ? 'publish.noPlatforms' : 'publish.notARelease'));
    }
  };

  const targets = release?.descriptor.artifacts.map((a) => a.target) ?? [];
  const ready =
    release !== null &&
    targets.length > 0 &&
    targets.every((target) => files[target] !== undefined);

  const submit = async () => {
    if (!release) return;
    setBusy(true);
    setError(null);
    const uploads: Record<string, string> = {};

    try {
      for (const artifact of release.descriptor.artifacts) {
        const file = files[artifact.target]!;
        setProgress(t('publish.hashing', { target: artifact.target }));
        const sha256 = await sha256Of(file);

        const { uploadId } = await endpoints.startUpload(slug, {
          target: artifact.target,
          filename: artifact.filename,
          sizeBytes: file.size,
          sha256,
        });
        uploads[artifact.target] = uploadId;

        for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
          setProgress(
            t('publish.uploading', {
              target: artifact.target,
              percent: Math.round((offset / file.size) * 100),
            }),
          );
          await endpoints.appendChunk(
            slug,
            uploadId,
            offset,
            file.slice(offset, offset + CHUNK_BYTES),
          );
        }
      }

      setProgress(t('publish.publishing'));
      await endpoints.publishRelease(slug, { release, uploads });
      await queryClient.invalidateQueries({ queryKey: ['releases', slug] });
      await queryClient.invalidateQueries({ queryKey: ['current-builds', slug] });
      close();
    } catch (cause) {
      setError(messageFor(cause, t));
      // Half-finished uploads are not left behind to expire on their own.
      for (const uploadId of Object.values(uploads)) {
        await endpoints.abortUpload(slug, uploadId).catch(() => undefined);
      }
      setProgress(null);
    } finally {
      setBusy(false);
    }
  };

  const command = [
    'npx @visnyk/manifest sign \\',
    `  --product ${slug} \\`,
    `  --versioning ${product.versioning} --version ${product.versioning === 'date' ? '2026.08.23' : '1.0.0'} \\`,
    '  --channel stable \\',
    '  --artifact esp32=build/firmware.bin \\',
    '  --out release.json',
  ].join('\n');

  return (
    <Dialog open={open} title={t('publish.title')} onClose={close}>
      <div className="flex flex-col gap-3">
        {error ? <Callout>{error}</Callout> : null}

        <p className="text-xs text-muted">{t('publish.help')}</p>
        <pre className="vk-scroll overflow-x-auto rounded-[--radius-sm] bg-hover p-2.5 font-mono text-xs text-muted">
          {command}
        </pre>

        <Field label={t('publish.releaseFile')} htmlFor="publish-release">
          <Input
            id="publish-release"
            type="file"
            accept=".json,application/json"
            onChange={readRelease}
          />
        </Field>

        {release ? (
          <div className="flex flex-col gap-2 rounded-[--radius-md] border border-line p-2.5">
            <p className="text-xs text-muted">
              {t('publish.willPublish', {
                version: release.descriptor.version,
                channel: release.descriptor.channel,
              })}
            </p>
            {release.descriptor.artifacts.map((artifact) => (
              <Field
                key={artifact.target}
                label={artifact.target}
                hint={artifact.filename}
                htmlFor={`publish-${artifact.target}`}
              >
                <Input
                  id={`publish-${artifact.target}`}
                  type="file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) setFiles((current) => ({ ...current, [artifact.target]: file }));
                  }}
                />
              </Field>
            ))}
          </div>
        ) : null}

        {progress ? <p className="tabular text-xs text-muted">{progress}</p> : null}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={close} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!ready || busy} onClick={() => void submit()}>
            {busy ? <Spinner /> : null}
            {t('publish.submit')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
