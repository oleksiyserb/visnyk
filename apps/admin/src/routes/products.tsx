import { useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  endpoints,
  type Audience,
  type Product,
  type ProductKind,
  type VersionScheme,
} from '../lib/api.js';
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
  const applications = (products.data ?? []).filter((row) => row.kind !== 'firmware');
  const firmware = (products.data ?? []).filter((row) => row.kind === 'firmware');

  return (
    <div className="flex flex-col gap-4">
      <Card
        title={t('products.applications')}
        actions={
          me.data?.isServerAdmin ? (
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              {t('products.create')}
            </Button>
          ) : null
        }
      >
        <Collection
          query={products}
          empty={t('products.empty')}
          isEmpty={applications.length === 0}
        >
          {() => <ProductTable rows={applications} />}
        </Collection>
      </Card>

      {firmware.length > 0 ? (
        <Card title={t('products.firmware')}>
          <ProductTable rows={firmware} />
        </Card>
      ) : null}

      <CreateProductDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

/**
 * Two cards rather than two sections in one: administratively a Firmware is a Product and
 * nothing else (ADR-0013), but two tables stacked under one heading each sized their own
 * columns, so the same four headings landed in different places. Separate cards are
 * separate objects, and nothing has to line up with anything.
 */
function ProductTable({ rows }: { rows: Product[] }) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;

  return (
    <Table
      widths={['38%', '12%', '30%', '20%']}
      head={[t('products.name'), t('products.audience'), t('products.slug'), t('products.current')]}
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
  );
}

function CreateProductDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [audience, setAudience] = useState<Audience>('internal');
  const [kind, setKind] = useState<ProductKind>('application');
  const [versioning, setVersioning] = useState<VersionScheme>('semver');
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      endpoints.createProduct({
        name,
        audience,
        kind,
        versioning,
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
        <Field label={t('products.kind')} hint={t('products.kindHint')} htmlFor="product-kind">
          <Select
            id="product-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as ProductKind)}
          >
            <option value="application">{t('products.kindApplication')}</option>
            <option value="firmware">{t('products.kindFirmware')}</option>
          </Select>
        </Field>
        <Field
          label={t('versions.versioning')}
          hint={t('products.versioningHint')}
          htmlFor="product-versioning"
        >
          <Select
            id="product-versioning"
            value={versioning}
            onChange={(e) => setVersioning(e.target.value as VersionScheme)}
          >
            <option value="semver">{t('versions.semver')}</option>
            <option value="date">{t('versions.date')}</option>
          </Select>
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
