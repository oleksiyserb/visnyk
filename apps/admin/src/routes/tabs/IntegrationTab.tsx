import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Integration } from '../../lib/api.js';
import { Button, Callout, Card, EmptyState, Spinner } from '../../components/ui.jsx';

export function IntegrationTab({ slug }: { slug: string }) {
  const { t } = useTranslation();

  const info = useQuery<Integration>({
    queryKey: ['integration', slug],
    queryFn: () => endpoints.integration(slug),
  });

  if (info.isPending) {
    return (
      <Card>
        <EmptyState>
          <Spinner />
        </EmptyState>
      </Card>
    );
  }
  if (!info.data) return null;

  const data = info.data;
  const keyIds = Object.keys(data.releaseKeys);
  const firstKey = keyIds[0];
  const serverKeyLines = Object.entries(data.serverKeys).map(
    ([id, key]) => `    '${id}': '${key}',`,
  );

  return (
    <div className="flex flex-col gap-4">
      <Card title={t('integration.step1')}>
        <Steps>
          <Step n={1} title={t('integration.keygenTitle')} note={t('integration.keygenNote')}>
            <Snippet text="npx @visnyk/manifest keygen" />
          </Step>
          <Step n={2} title={t('integration.registerKeyTitle')} note={t('integration.registerKeyNote')}>
            {keyIds.length === 0 ? (
              <Callout tone="warning">{t('integration.noKeys')}</Callout>
            ) : (
              <Snippet text={keyIds.join('\n')} label={t('integration.registeredKeys')} />
            )}
          </Step>
          <Step n={3} title={t('integration.ciTokenTitle')} note={t('integration.ciTokenNote')} />
        </Steps>
      </Card>

      <Card title={t('integration.step2')}>
        <Steps>
          <Step n={4} title={t('integration.secretsTitle')} note={t('integration.secretsNote')}>
            <Snippet
              text={[
                `VISNYK_SERVER=${data.serverUrl}`,
                `VISNYK_PRODUCT_SLUG=${data.productSlug}`,
              ].join('\n')}
            />
          </Step>
          <Step n={5} title={t('integration.publishTitle')} note={t('integration.publishNote')}>
            <Snippet
              text={[
                'npx @visnyk/manifest sign \\',
                `  --product ${data.productSlug} --version 1.4.2 --channel stable \\`,
                '  --artifact windows-x64=dist/Setup.exe \\',
                '  --out release.json',
                '',
                'npx @visnyk/manifest publish \\',
                `  --server ${data.serverUrl} --product ${data.productSlug} \\`,
                '  --release release.json \\',
                '  --artifact windows-x64=dist/Setup.exe',
              ].join('\n')}
            />
          </Step>
        </Steps>
      </Card>

      <Card title={t('integration.step3')}>
        <Steps>
          <Step n={6} title={t('integration.clientTitle')} note={t('integration.clientNote')}>
            <Snippet
              text={[
                "import { VisnykClient, fileStorage } from '@visnyk/client-sdk';",
                '',
                'const client = new VisnykClient({',
                `  server: '${data.serverUrl}',`,
                `  productSlug: '${data.productSlug}',`,
                firstKey
                  ? `  releaseKeys: { '${firstKey}': '${data.releaseKeys[firstKey]}' },`
                  : '  releaseKeys: { /* register a signing key first */ },',
                '  serverKeys: {',
                ...serverKeyLines,
                '  },',
                "  storage: fileStorage(configPath('visnyk.json')),",
                "  target: 'windows-x64',",
                '  currentVersion: app.getVersion(),',
                '});',
              ].join('\n')}
            />
          </Step>
          <Step n={7} title={t('integration.signInTitle')} note={t('integration.signInNote')}>
            <Snippet
              text={[
                'const policy = await client.policy();',
                '// render exactly policy.collectFields, mark policy.requiredFields',
                '',
                "let state = await client.activate('this-machine');",
                "if (state.state === 'not_registered') {",
                '  state = await client.register({ identifier, fields });',
                '}',
                "// 'awaiting_approval' → show a waiting screen and retry on next start",
              ].join('\n')}
            />
          </Step>
          <Step n={8} title={t('integration.updateTitle')} note={t('integration.updateNote')}>
            <Snippet
              text={[
                'const update = await client.checkForUpdate();',
                'if (update) {',
                '  const bytes = await client.download(update); // hash-checked',
                '  installAndRestart(bytes);',
                '}',
              ].join('\n')}
            />
          </Step>
        </Steps>
      </Card>

      <Card title={t('integration.endpointsTitle')}>
        <dl className="divide-y divide-line">
          {Object.entries(data.endpoints).map(([name, url]) => (
            <div key={name} className="flex flex-wrap items-baseline gap-x-3 px-3 py-1.5">
              <dt className="w-20 shrink-0 text-xs font-medium text-muted">{name}</dt>
              <dd className="font-mono text-xs break-all text-ink select-all">{url}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <p className="text-xs text-faint">{t('integration.slugNote')}</p>
    </div>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="divide-y divide-line">{children}</ol>;
}

function Step({
  n,
  title,
  note,
  children,
}: {
  n: number;
  title: string;
  note?: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex gap-3 px-3 py-3">
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-medium text-accent">
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h3 className="text-sm font-medium text-ink">{title}</h3>
        {note ? <p className="text-xs text-muted">{note}</p> : null}
        {children}
      </div>
    </li>
  );
}

function Snippet({ text, label }: { text: string; label?: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  return (
    <div className="relative">
      {label ? <p className="mb-1 text-xs text-faint">{label}</p> : null}
      <pre className="vk-scroll overflow-x-auto rounded-[--radius-md] border border-line bg-sunken p-2 font-mono text-xs text-ink">
        {text}
      </pre>
      <Button
        size="sm"
        variant="ghost"
        className="absolute top-0 right-0"
        onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
      >
        {copied ? t('keys.copied') : t('keys.copy')}
      </Button>
    </div>
  );
}
