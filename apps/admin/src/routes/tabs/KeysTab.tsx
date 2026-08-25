import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Publisher, type SigningKey } from '../../lib/api.js';
import { formatDate, formatRelative } from '../../lib/format.js';
import { messageFor } from '../../lib/errors.js';
import { useElevation } from '../../components/Elevation.jsx';
import { Collection } from '../../components/Collection.jsx';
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
  Spinner,
  Table,
} from '../../components/ui.jsx';

export function KeysTab({ slug }: { slug: string }) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-4">
      <SigningKeys slug={slug} />
      <Publishers slug={slug} />
      <p className="text-xs text-faint">{t('keys.help')}</p>
    </div>
  );
}

function SigningKeys({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [adding, setAdding] = useState(false);
  const [publicKey, setPublicKey] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);

  const keys = useQuery<SigningKey[]>({
    queryKey: ['keys', slug],
    queryFn: () => endpoints.signingKeys(slug),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['keys', slug] });

  const add = useMutation({
    mutationFn: () => endpoints.addSigningKey(slug, publicKey, label || undefined),
    onSuccess: async () => {
      await refresh();
      setAdding(false);
      setPublicKey('');
      setLabel('');
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const retire = useMutation({
    mutationFn: (keyId: string) => guard(() => endpoints.retireSigningKey(slug, keyId)),
    onSuccess: refresh,
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    add.mutate();
  };

  return (
    <Card
      title={t('keys.title')}
      actions={
        <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
          {t('keys.add')}
        </Button>
      }
    >
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      <Collection query={keys} empty={t('keys.empty')}>
        {(rows) => (
          <Table
            widths={['30%', '30%', '22%', '18%']}
            head={[t('keys.keyId'), t('keys.label'), t('products.created'), '']}
          >
            {rows.map((key) => (
              <Row key={key.keyId}>
                <Cell>
                  <code className="font-mono text-xs select-all">{key.keyId}</code>
                </Cell>
                <Cell className="text-muted">{key.label ?? t('common.none')}</Cell>
                <Cell className="text-muted">{formatDate(key.createdAt)}</Cell>
                <Cell className="text-right">
                  {key.retiredAt ? (
                    <Badge tone="danger">{t('keys.retired')}</Badge>
                  ) : (
                    <Button size="sm" variant="danger" onClick={() => retire.mutate(key.keyId)}>
                      {t('keys.retire')}
                    </Button>
                  )}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>

      <Dialog open={adding} title={t('keys.add')} onClose={() => setAdding(false)}>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field
            label={t('keys.publicKey')}
            htmlFor="public-key"
            hint="visnyk-sign keygen prints this as PUBLIC_KEY"
          >
            <Input
              id="public-key"
              required
              className="font-mono"
              value={publicKey}
              onChange={(e) => setPublicKey(e.target.value.trim())}
            />
          </Field>
          <Field label={t('keys.label')} htmlFor="key-label">
            <Input id="key-label" value={label} onChange={(e) => setLabel(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={add.isPending}>
              {add.isPending ? <Spinner /> : null}
              {t('keys.add')}
            </Button>
          </div>
        </form>
      </Dialog>
    </Card>
  );
}

function Publishers({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [issued, setIssued] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = useQuery<Publisher[]>({
    queryKey: ['publishers', slug],
    queryFn: () => endpoints.publishers(slug),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['publishers', slug] });

  const create = useMutation({
    mutationFn: () => endpoints.createPublisher(slug, name),
    onSuccess: async (result) => {
      await refresh();
      setIssued(result.token);
      setName('');
      setCreating(false);
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => guard(() => endpoints.revokePublisher(slug, id)),
    onSuccess: refresh,
    onError: (cause) => setError(messageFor(cause, t)),
  });

  return (
    <Card
      title={t('keys.publishers')}
      actions={
        <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
          {t('keys.newPublisher')}
        </Button>
      }
    >
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      <Collection query={list} empty={t('keys.publishersEmpty')}>
        {(rows) => (
          <Table
            widths={['30%', '28%', '22%', '20%']}
            head={[t('keys.publisherName'), 'Token', t('keys.lastUsed'), '']}
          >
            {rows.map((publisher) => (
              <Row key={publisher.id}>
                <Cell className="font-medium">{publisher.name}</Cell>
                <Cell>
                  <code className="font-mono text-xs text-muted">{publisher.tokenPrefix}…</code>
                </Cell>
                <Cell className="text-muted">
                  {formatRelative(publisher.lastUsedAt) ?? t('installations.never')}
                </Cell>
                <Cell className="text-right">
                  {publisher.revokedAt ? (
                    <Badge tone="danger">{t('status.revoked')}</Badge>
                  ) : (
                    <Button size="sm" variant="danger" onClick={() => revoke.mutate(publisher.id)}>
                      {t('keys.revoke')}
                    </Button>
                  )}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>

      <Dialog open={creating} title={t('keys.newPublisher')} onClose={() => setCreating(false)}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            create.mutate();
          }}
          className="flex flex-col gap-3"
        >
          <p className="text-xs text-muted">{t('keys.publishersHelp')}</p>
          <Field label={t('keys.publisherName')} htmlFor="publisher-name">
            <Input
              id="publisher-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={create.isPending}>
              {create.isPending ? <Spinner /> : null}
              {t('keys.newPublisher')}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={issued !== null}
        title={t('keys.newPublisher')}
        onClose={() => {
          setIssued(null);
          setCopied(false);
        }}
      >
        <div className="flex flex-col gap-3">
          <Callout tone="warning">{t('keys.tokenOnce')}</Callout>
          <code className="rounded-[--radius-md] border border-line bg-sunken p-2 font-mono text-xs break-all select-all">
            {issued}
          </code>
          <div className="flex justify-end gap-2">
            <Button
              onClick={() => {
                if (issued) void navigator.clipboard.writeText(issued).then(() => setCopied(true));
              }}
            >
              {copied ? t('keys.copied') : t('keys.copy')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setIssued(null);
                setCopied(false);
              }}
            >
              {t('common.close')}
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}
