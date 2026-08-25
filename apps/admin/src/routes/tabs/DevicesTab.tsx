import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Device, type ProvisioningKey } from '../../lib/api.js';
import { formatRelative } from '../../lib/format.js';
import { messageFor } from '../../lib/errors.js';
import { useElevation } from '../../components/Elevation.jsx';
import { Collection } from '../../components/Collection.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import {
  Badge,
  Button,
  Callout,
  Card,
  Cell,
  Dialog,
  Field,
  Input,
  MoreActions,
  Row,
  Select,
  Table,
} from '../../components/ui.jsx';

/** A Firmware Product's fleet: the boards that fetch for themselves. See ADR-0017. */
export function DevicesTab({ slug }: { slug: string }) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-4">
      <Fleet slug={slug} />
      <ProvisioningKeys slug={slug} />
      <p className="text-xs text-faint">{t('devices.hint')}</p>
    </div>
  );
}

function Fleet({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [error, setError] = useState<string | null>(null);

  const devices = useQuery<Device[]>({
    queryKey: ['devices', slug],
    queryFn: () => endpoints.devices(slug),
    refetchInterval: 30_000,
  });

  const onError = (cause: unknown) => setError(messageFor(cause, t));
  const onSuccess = () => {
    setError(null);
    void queryClient.invalidateQueries({ queryKey: ['devices', slug] });
  };

  const suspend = useMutation({
    mutationFn: (id: string) => endpoints.suspendDevice(slug, id),
    onSuccess,
    onError,
  });
  const restore = useMutation({
    mutationFn: (id: string) => endpoints.restoreDevice(slug, id),
    onSuccess,
    onError,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => guard(() => endpoints.revokeDevice(slug, id)),
    onSuccess,
    onError,
  });
  const unlock = useMutation({
    mutationFn: (id: string) => endpoints.allowReprovision(slug, id),
    onSuccess,
    onError,
  });
  const channel = useMutation({
    mutationFn: ({ id, to }: { id: string; to: 'stable' | 'beta' }) =>
      endpoints.setDeviceChannel(slug, id, to),
    onSuccess,
    onError,
  });

  return (
    <Card title={t('devices.title')}>
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      <Collection query={devices} empty={t('devices.empty')}>
        {(rows) => (
          <Table
            widths={['24%', '10%', '12%', '16%', '15%', '23%']}
            head={[
              t('devices.board'),
              t('devices.target'),
              t('devices.version'),
              t('installations.lastSeen'),
              t('devices.channel'),
              '',
            ]}
          >
            {rows.map((device) => (
              <Row key={device.id}>
                {/* Two lines whether or not it has a label, so every row is one height. */}
                <Cell>
                  <div className="truncate">
                    <code className="font-mono text-xs select-all">{device.hardwareId}</code>
                  </div>
                  <div className="truncate text-xs text-faint">
                    {device.label ?? t('common.none')}
                  </div>
                </Cell>
                <Cell className="truncate">
                  <code className="font-mono text-xs text-muted">
                    {device.target ?? t('common.none')}
                  </code>
                </Cell>
                <Cell className="tabular truncate">
                  {device.currentVersion ?? <span className="text-faint">{t('common.none')}</span>}
                </Cell>
                <Cell className="truncate text-muted">
                  {formatRelative(device.lastSeenAt) ?? t('installations.never')}
                </Cell>
                <Cell>
                  <Select
                    aria-label={t('devices.channel')}
                    value={device.channel}
                    disabled={device.status !== 'active'}
                    onChange={(e) =>
                      channel.mutate({ id: device.id, to: e.target.value as 'stable' | 'beta' })
                    }
                  >
                    <option value="stable">{t('status.stable')}</option>
                    <option value="beta">{t('status.beta')}</option>
                  </Select>
                </Cell>
                <Cell>
                  <div className="flex flex-nowrap items-center justify-end gap-1.5 whitespace-nowrap">
                    {device.reprovisionAllowed ? (
                      <Badge tone="accent">{t('devices.awaitingReflash')}</Badge>
                    ) : null}
                    {device.refusedProvisions > 0 ? (
                      // A marker rather than a badge: a second one on this line pushed the
                      // channel out of its own column.
                      <span
                        title={t('devices.refused', { count: device.refusedProvisions })}
                        aria-label={t('devices.refused', { count: device.refusedProvisions })}
                        className="text-warning"
                      >
                        &#9888; {device.refusedProvisions}
                      </span>
                    ) : null}
                    <StatusBadge status={device.status} />

                    {device.status === 'suspended' ? (
                      <Button size="sm" onClick={() => restore.mutate(device.id)}>
                        {t('devices.restore')}
                      </Button>
                    ) : null}
                    {device.status === 'active' ? (
                      <MoreActions label={t('common.more')}>
                        {device.reprovisionAllowed ? null : (
                          <Button size="sm" onClick={() => unlock.mutate(device.id)}>
                            {t('devices.allowReprovision')}
                          </Button>
                        )}
                        <Button size="sm" onClick={() => suspend.mutate(device.id)}>
                          {t('devices.suspend')}
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => revoke.mutate(device.id)}>
                          {t('devices.revoke')}
                        </Button>
                      </MoreActions>
                    ) : null}
                  </div>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>
    </Card>
  );
}

function ProvisioningKeys({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [issued, setIssued] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const keys = useQuery<ProvisioningKey[]>({
    queryKey: ['provisioning-keys', slug],
    queryFn: () => endpoints.provisioningKeys(slug),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['provisioning-keys', slug] });

  const add = useMutation({
    mutationFn: () => guard(() => endpoints.addProvisioningKey(slug, label)),
    onSuccess: async (created) => {
      await refresh();
      setAdding(false);
      setLabel('');
      // The only time this value exists outside a firmware image: the server keeps a hash.
      setIssued(created.key);
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const retire = useMutation({
    mutationFn: (id: string) => guard(() => endpoints.retireProvisioningKey(slug, id)),
    onSuccess: () => void refresh(),
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    add.mutate();
  };

  return (
    <Card
      title={t('devices.keysTitle')}
      actions={
        <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
          {t('devices.addKey')}
        </Button>
      }
    >
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      <Collection query={keys} empty={t('devices.keysEmpty')}>
        {(rows) => (
          <Table
            widths={['24%', '34%', '22%', '20%']}
            head={[t('devices.keyPrefix'), t('keys.label'), t('devices.lastUsed'), '']}
          >
            {rows.map((key) => (
              <Row key={key.id}>
                <Cell className="truncate">
                  <code className="font-mono text-xs">{key.prefix}…</code>
                </Cell>
                <Cell className="truncate text-muted" title={key.label}>
                  {key.label}
                </Cell>
                <Cell className="truncate text-muted">
                  {formatRelative(key.lastUsedAt) ?? t('devices.neverUsed')}
                </Cell>
                <Cell className="text-right">
                  {key.retiredAt ? (
                    <Badge tone="danger">{t('keys.retired')}</Badge>
                  ) : (
                    <Button size="sm" variant="danger" onClick={() => retire.mutate(key.id)}>
                      {t('keys.retire')}
                    </Button>
                  )}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>

      <p className="border-t border-line px-3 py-2 text-xs text-faint">{t('devices.keysHint')}</p>

      <Dialog open={adding} title={t('devices.addKey')} onClose={() => setAdding(false)}>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label={t('keys.label')} htmlFor="provisioning-label" hint={t('devices.labelHint')}>
            <Input
              id="provisioning-label"
              required
              placeholder={t('devices.labelExample')}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={add.isPending}>
              {t('devices.addKey')}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={issued !== null} title={t('devices.keyIssued')} onClose={() => setIssued(null)}>
        <div className="flex flex-col gap-3">
          <Callout tone="warning">{t('devices.keyIssuedWarning')}</Callout>
          <code className="rounded-[--radius-md] border border-line bg-sunken p-3 font-mono text-xs break-all select-all">
            {issued}
          </code>
          <div className="flex justify-end">
            <Button variant="primary" onClick={() => setIssued(null)}>
              {t('common.done')}
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}
