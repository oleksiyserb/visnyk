import { useRouter } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button, Callout, Card } from './ui.jsx';

/**
 * One screen failing must not take the console with it. Rendered inside the layout, so the
 * navigation stays reachable and the reader can leave rather than reload.
 */
export function RouteError({ error }: { error: Error }) {
  const { t } = useTranslation();
  const router = useRouter();

  return (
    <Card title={t('error.screenTitle')}>
      <div className="flex flex-col gap-3 p-3">
        <Callout>{t('error.screenBody')}</Callout>
        <code className="vk-scroll overflow-x-auto rounded-[--radius-sm] bg-hover px-2.5 py-1.5 font-mono text-xs text-muted">
          {error.message}
        </code>
        <div>
          <Button onClick={() => void router.invalidate()}>{t('common.retry')}</Button>
        </div>
      </div>
    </Card>
  );
}
