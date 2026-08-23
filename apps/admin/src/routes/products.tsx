import { useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Audience, type Product } from '../lib/api.js';
import { messageFor } from '../lib/errors.js';
import { Collection } from '../components/Collection.jsx';
import {
  Badge,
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
} from '../components/ui.jsx';
import { useMe } from './layout.jsx';

export function ProductsPage() {
  const { t } = useTranslation();
  const me = useMe();
  const [creating, setCreating] = useState(false);

  const products = useQuery<Product[]>({ queryKey: ['products'], queryFn: endpoints.products });

  return (
    <div className="flex flex-col gap-4">
      <Card
        title={t('products.title')}
        actions={
          me.data?.isServerAdmin ? (
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              {t('products.create')}
            </Button>
          ) : null
        }
      >
        <Collection query={products} empty={t('products.empty')}>
          {(rows) => (
            <Table
              head={[
                t('products.name'),
                t('products.audience'),
                t('products.slug'),
                t('products.current'),
              ]}
            >
              {rows.map((product) => (
                <Row key={product.id}>
                  <Cell>
                    <Link
                      to="/products/$slug"
                      params={{ slug: product.slug }}
                      search={{ tab: 'releases' as const }}
                      className="font-medium text-ink hover:text-accent"
                    >
                      {product.name}
                    </Link>
                    {product.description ? (
                      <span className="ml-2 text-xs text-faint">{product.description}</span>
                    ) : null}
                  </Cell>
                  <Cell>
                    <Badge tone={product.audience === 'external' ? 'warning' : 'neutral'}>
                      {product.audience}
                    </Badge>
                  </Cell>
                  <Cell>
                    <code className="font-mono text-xs text-muted select-all">{product.slug}</code>
                  </Cell>
                  <Cell className="tabular">
                    {product.currentVersion ? (
                      <code className="font-mono text-xs">{product.currentVersion}</code>
                    ) : (
                      <span className="text-faint">{t('products.nothingPublished')}</span>
                    )}
                  </Cell>
                </Row>
              ))}
            </Table>
          )}
        </Collection>
      </Card>

      <CreateProductDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

function CreateProductDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [audience, setAudience] = useState<Audience>('internal');
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      endpoints.createProduct({
        name,
        audience,
        ...(description ? { description } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['products'] });
      setName('');
      setDescription('');
      onClose();
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    create.mutate();
  };

  return (
    <Dialog open={open} title={t('products.createTitle')} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        {error ? <Callout>{error}</Callout> : null}
        <Field label={t('products.name')} htmlFor="product-name">
          <Input
            id="product-name"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={t('products.description')} htmlFor="product-description">
          <Input
            id="product-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <Field label={t('products.audience')} htmlFor="product-audience">
          <Select
            id="product-audience"
            value={audience}
            onChange={(e) => setAudience(e.target.value as Audience)}
          >
            <option value="internal">{t('products.audienceInternal')}</option>
            <option value="external">{t('products.audienceExternal')}</option>
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={create.isPending}>
            {create.isPending ? <Spinner /> : null}
            {t('products.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
