import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Component, type Integration } from '../../lib/api.js';
import { Button, Callout, Card, EmptyState, Select, Spinner } from '../../components/ui.jsx';
import {
  CLIENT_LANGUAGES,
  CLIENT_LANGUAGE_NAMES,
  snippetsFor,
  type ClientLanguage,
} from './clientSnippets.js';

const LANGUAGE_KEY = 'visnyk.integrationLanguage';

export function IntegrationTab({ slug }: { slug: string }) {
  const { t } = useTranslation();

  const [language, setLanguageState] = useState<ClientLanguage>(() => {
    const stored = localStorage.getItem(LANGUAGE_KEY);
    return CLIENT_LANGUAGES.includes(stored as ClientLanguage)
      ? (stored as ClientLanguage)
      : 'cpp';
  });
  const setLanguage = (next: ClientLanguage) => {
    localStorage.setItem(LANGUAGE_KEY, next);
    setLanguageState(next);
  };

  const info = useQuery<Integration>({
    queryKey: ['integration', slug],
    queryFn: () => endpoints.integration(slug),
  });

  const components = useQuery<Component[]>({
    queryKey: ['components', slug],
    queryFn: () => endpoints.components(slug),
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
  const snippets = snippetsFor(language, {
    serverUrl: data.serverUrl,
    productSlug: data.productSlug,
    releaseKeys: data.releaseKeys,
    serverKeys: data.serverKeys,
    // Whatever the Product actually ships, so the snippet is copy-paste correct.
    component: components.data?.[0]?.name ?? 'default',
  });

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

      <Card
        title={t('integration.step3')}
        actions={
          <Select
            value={language}
            aria-label={t('integration.language')}
            onChange={(e) => setLanguage(e.target.value as ClientLanguage)}
            className="w-auto"
          >
            {CLIENT_LANGUAGES.map((item) => (
              <option key={item} value={item}>
                {CLIENT_LANGUAGE_NAMES[item]}
              </option>
            ))}
          </Select>
        }
      >
        <Steps>
          <Step n={6} title={t('integration.clientTitle')} note={t('integration.clientNote')}>
            <Snippet text={snippets.create} />
          </Step>
          <Step n={7} title={t('integration.signInTitle')} note={t('integration.signInNote')}>
            <Snippet text={snippets.signIn} />
          </Step>
          <Step n={8} title={t('integration.updateTitle')} note={t('integration.updateNote')}>
            <Snippet text={snippets.update} />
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
