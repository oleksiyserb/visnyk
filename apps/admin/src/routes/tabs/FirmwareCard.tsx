import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { endpoints, type CarriedFirmware, type Carrier, type Product } from '../../lib/api.js';
import { messageFor } from '../../lib/errors.js';
import { Collection } from '../../components/Collection.jsx';
import {
  Badge,
  Button,
  Callout,
  Card,
  Cell,
  Row,
  Select,
  Spinner,
  Table,
} from '../../components/ui.jsx';

/**
 * An Application declares the Firmware it ships; a Firmware shows what carries it, that
 * being the only way anybody reaches it. See ADR-0013.
 */
export function FirmwareCard({ slug, product }: { slug: string; product: Product }) {
  return product.kind === 'firmware' ? <CarriedBy slug={slug} /> : <Carries slug={slug} />;
}

function Carries({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [firmwareSlug, setFirmwareSlug] = useState('');
  const [error, setError] = useState<string | null>(null);

  const carries = useQuery<CarriedFirmware[]>({
    queryKey: ['carries', slug],
    queryFn: () => endpoints.carries(slug),
  });
  const products = useQuery<Product[]>({ queryKey: ['products'], queryFn: endpoints.products });

  const carried = new Set((carries.data ?? []).map((item) => item.slug));
  const available = (products.data ?? []).filter(
    (item) => item.kind === 'firmware' && !carried.has(item.slug),
  );

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['carries', slug] });
    setError(null);
  };

  const add = useMutation({
    mutationFn: () => endpoints.addFirmware(slug, firmwareSlug.trim()),
    onSuccess: async () => {
      setFirmwareSlug('');
      await refresh();
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => endpoints.removeFirmware(slug, id),
    onSuccess: refresh,
    onError: (cause: unknown) => setError(messageFor(cause, t)),
  });

  return (
    <Card title={t('firmware.title')}>
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      <Collection query={carries} empty={t('firmware.empty')}>
        {(rows) => (
          <Table
            widths={['45%', '20%', '15%', '20%']}
            head={[t('products.name'), t('versions.versioning'), t('product.releases'), '']}
          >
            {rows.map((item) => (
              <Row key={item.id}>
                <Cell>
                  <Link
                    to="/products/$slug"
                    params={{ slug: item.slug }}
                    search={{ tab: 'releases' as const }}
                    className="font-medium text-ink hover:text-accent"
                  >
                    {item.name}
                  </Link>
                </Cell>
                <Cell>
                  <Badge tone={item.versioning === 'date' ? 'accent' : 'neutral'}>
                    {t(`versions.${item.versioning}`)}
                  </Badge>
                </Cell>
                <Cell className="tabular text-muted">{item.releaseCount}</Cell>
                <Cell className="text-right">
                  <Button size="sm" variant="danger" onClick={() => remove.mutate(item.id)}>
                    {t('firmware.remove')}
                  </Button>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>

      {/* Chosen from what exists rather than typed: a slug is unguessable by design, so
          asking for one by hand could only ever produce "no such product". */}
      <div className="flex flex-wrap items-end gap-2 border-t border-line p-3">
        <Select
          className="w-auto min-w-64 flex-1"
          value={firmwareSlug}
          disabled={available.length === 0}
          onChange={(e) => setFirmwareSlug(e.target.value)}
          aria-label={t('firmware.add')}
        >
          <option value="">
            {available.length === 0 ? t('firmware.noneLeft') : t('firmware.choose')}
          </option>
          {available.map((item) => (
            <option key={item.id} value={item.slug}>
              {item.name}
            </option>
          ))}
        </Select>
        <Button
          variant="primary"
          disabled={firmwareSlug === '' || add.isPending}
          onClick={() => add.mutate()}
        >
          {add.isPending ? <Spinner /> : null}
          {t('firmware.add')}
        </Button>
      </div>
      {available.length === 0 && (carries.data?.length ?? 0) === 0 ? (
        <p className="px-3 text-xs text-faint">{t('firmware.noFirmwareYet')}</p>
      ) : null}

      <p className="px-3 pb-3 text-xs text-faint">{t('firmware.hint')}</p>
    </Card>
  );
}

function CarriedBy({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const carriers = useQuery<Carrier[]>({
    queryKey: ['carried-by', slug],
    queryFn: () => endpoints.carriedBy(slug),
  });

  return (
    <Card title={t('firmware.carriedBy')}>
      <Collection query={carriers} empty={t('firmware.carriedByNobody')}>
        {(rows) => (
          <Table widths={['70%', '30%']} head={[t('products.name'), '']}>
            {rows.map((item) => (
              <Row key={item.id}>
                <Cell>
                  <Link
                    to="/products/$slug"
                    params={{ slug: item.slug }}
                    search={{ tab: 'releases' as const }}
                    className="font-medium text-ink hover:text-accent"
                  >
                    {item.name}
                  </Link>
                </Cell>
                <Cell className="text-right">
                  <code className="font-mono text-xs text-faint select-all">{item.slug}</code>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>

      <p className="px-3 pb-3 text-xs text-faint">{t('firmware.carriedByHint')}</p>
    </Card>
  );
}
