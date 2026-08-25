import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type MailTestResult, type NotificationStatus } from '../lib/api.js';
import { messageFor } from '../lib/errors.js';
import { Button, Callout, Card, Spinner } from '../components/ui.jsx';

export function NotificationsCard() {
  const { t } = useTranslation();
  const [result, setResult] = useState<MailTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const status = useQuery<NotificationStatus>({
    queryKey: ['notifications'],
    queryFn: endpoints.notifications,
    refetchInterval: 60_000,
  });

  const test = useMutation({
    mutationFn: endpoints.testMail,
    onSuccess: (value) => {
      setResult(value);
      setError(null);
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  if (status.isPending || !status.data) {
    return (
      <Card title={t('notifications.title')}>
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      </Card>
    );
  }

  const data = status.data;

  return (
    <Card
      title={t('notifications.title')}
      actions={
        data.enabled ? (
          <Button size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? <Spinner /> : null}
            {test.isPending ? t('notifications.testing') : t('notifications.test')}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-3 p-3">
        <Callout tone={data.enabled ? 'success' : 'warning'}>
          {data.enabled ? t('notifications.on') : t('notifications.off')}
        </Callout>

        {!data.enabled ? (
          <p className="text-xs text-faint">{t('notifications.configure')}</p>
        ) : null}

        <p className="text-sm text-muted">
          {data.requestsWaiting > 0
            ? t('notifications.waiting', {
                requests: data.requestsWaiting,
                products: data.productsWaiting,
              })
            : t('notifications.nothingWaiting')}
        </p>

        {data.productsWithNobodyToTell > 0 ? (
          <Callout tone="warning">
            {t('notifications.nobodyToTell', { count: data.productsWithNobodyToTell })}
          </Callout>
        ) : null}

        {error ? <Callout>{error}</Callout> : null}
        {result ? (
          <Callout tone={result.sent ? 'success' : 'danger'}>
            {result.sent
              ? t('notifications.testOk', { to: result.to })
              : t('notifications.testFailed', { detail: result.detail })}
          </Callout>
        ) : null}
      </div>
    </Card>
  );
}
