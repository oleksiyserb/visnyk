import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Component, type VersionScheme } from '../../lib/api.js';
import { messageFor } from '../../lib/errors.js';
import {
  Badge,
  Button,
  Callout,
  Card,
  Cell,
  EmptyState,
  Field,
  Input,
  Row,
  Select,
  Spinner,
  Table,
} from '../../components/ui.jsx';

export function ComponentsCard({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [label, setLabel] = useState('');
  const [versioning, setVersioning] = useState<VersionScheme>('semver');
  const [error, setError] = useState<string | null>(null);

  const components = useQuery<Component[]>({
    queryKey: ['components', slug],
    queryFn: () => endpoints.components(slug),
  });

  const add = useMutation({
    mutationFn: () =>
      endpoints.addComponent(slug, {
        name: name.trim(),
        versioning,
        ...(label.trim() ? { label: label.trim() } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['components', slug] });
      setName('');
      setLabel('');
      setError(null);
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  return (
    <Card title={t('components.title')}>
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      {components.isPending ? (
        <EmptyState>
          <Spinner />
        </EmptyState>
      ) : components.data && components.data.length > 0 ? (
        <Table
          head={[t('components.name'), t('components.versioning'), t('product.releases'), '']}
        >
          {components.data.map((item) => (
            <Row key={item.id}>
              <Cell>
                <code className="font-mono text-sm font-medium">{item.name}</code>
                {item.label ? (
                  <span className="ml-2 text-xs text-faint">{item.label}</span>
                ) : null}
              </Cell>
              <Cell>
                <Badge tone={item.versioning === 'date' ? 'accent' : 'neutral'}>
                  {t(`components.${item.versioning}`)}
                </Badge>
              </Cell>
              <Cell className="tabular text-muted">{item.releaseCount}</Cell>
              <Cell className="text-right text-xs text-faint">
                {t(`components.${item.versioning}Example`)}
              </Cell>
            </Row>
          ))}
        </Table>
      ) : (
        <EmptyState>{t('components.empty')}</EmptyState>
      )}

      <div className="flex flex-wrap items-end gap-2 border-t border-line p-3">
        <div className="min-w-40 flex-1">
          <Field label={t('components.newName')} hint={t('components.nameHint')} htmlFor="c-name">
            <Input
              id="c-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="esp32"
            />
          </Field>
        </div>
        <div className="min-w-40 flex-1">
          <Field label={t('components.newLabel')} htmlFor="c-label">
            <Input id="c-label" value={label} onChange={(e) => setLabel(e.target.value)} />
          </Field>
        </div>
        <div className="min-w-36">
          <Field label={t('components.versioning')} htmlFor="c-versioning">
            <Select
              id="c-versioning"
              value={versioning}
              onChange={(e) => setVersioning(e.target.value as VersionScheme)}
            >
              <option value="semver">{t('components.semver')}</option>
              <option value="date">{t('components.date')}</option>
            </Select>
          </Field>
        </div>
        <Button
          variant="primary"
          disabled={name.trim().length < 2 || add.isPending}
          onClick={() => add.mutate()}
        >
          {add.isPending ? <Spinner /> : null}
          {t('components.add')}
        </Button>
      </div>

      <p className="px-3 pb-3 text-xs text-faint">{t('components.hint')}</p>
    </Card>
  );
}
