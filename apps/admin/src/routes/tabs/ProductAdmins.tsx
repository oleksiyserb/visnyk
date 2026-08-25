import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type ProductAdmin, type UserPage } from '../../lib/api.js';
import { messageFor } from '../../lib/errors.js';
import { useDebounced } from '../../lib/useDebounced.js';
import { useElevation } from '../../components/Elevation.jsx';
import { Collection } from '../../components/Collection.jsx';
import { Button, Callout, Card, Cell, Input, Row, Spinner, Table } from '../../components/ui.jsx';
import { useMe } from '../layout.jsx';

const RESULT_LIMIT = 8;

/** Only a Server Admin may change this, so the whole card is hidden from anyone else. */
export function ProductAdmins({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const me = useMe();
  const [filter, setFilter] = useState('');
  const [lookup, setLookup] = useState('');
  const [error, setError] = useState<string | null>(null);
  const q = useDebounced(lookup);

  const admins = useQuery<ProductAdmin[]>({
    queryKey: ['product-admins', slug],
    queryFn: () => endpoints.productAdmins(slug),
  });

  /**
   * Only ever asked once somebody types. Fetching the whole user table to fill a picker
   * was the previous behaviour, and it happened on every visit to this tab.
   */
  const candidates = useQuery<UserPage>({
    queryKey: ['user-search', q],
    queryFn: () => endpoints.users({ q, status: 'active' }),
    enabled: me.data?.isServerAdmin === true && q.trim().length > 0,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['product-admins', slug] });
  const onError = (cause: unknown) => setError(messageFor(cause, t));

  const add = useMutation({
    mutationFn: (userId: string) => endpoints.addProductAdmin(slug, userId),
    onSuccess: async () => {
      await refresh();
      setLookup('');
    },
    onError,
  });

  const remove = useMutation({
    mutationFn: (userId: string) => guard(() => endpoints.removeProductAdmin(slug, userId)),
    onSuccess: refresh,
    onError,
  });

  if (!me.data?.isServerAdmin) return null;

  const needle = filter.trim().toLowerCase();
  const shown = (admins.data ?? []).filter(
    (admin) =>
      !needle ||
      admin.identifier.toLowerCase().includes(needle) ||
      (admin.email ?? '').toLowerCase().includes(needle),
  );

  const alreadyAdmin = new Set((admins.data ?? []).map((a) => a.userId));
  const matches = (candidates.data?.users ?? []).filter((user) => !alreadyAdmin.has(user.id));

  return (
    <Card
      title={t('settings.admins')}
      actions={
        admins.data && admins.data.length > 0 ? (
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('settings.searchAdmins')}
            aria-label={t('settings.searchAdmins')}
            className="w-56"
          />
        ) : null
      }
    >
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      <Collection
        query={admins}
        empty={needle ? t('settings.noAdminMatches') : t('settings.adminsEmpty')}
        isEmpty={shown.length === 0}
      >
        {() => (
          <Table widths={['70%', '30%']} head={[t('users.user'), '']}>
            {shown.map((admin) => (
              <Row key={admin.userId}>
                <Cell>
                  <span className="font-medium">{admin.identifier}</span>
                  {admin.email ? (
                    <span className="ml-2 text-xs text-faint">{admin.email}</span>
                  ) : null}
                </Cell>
                <Cell className="text-right">
                  <Button size="sm" variant="danger" onClick={() => remove.mutate(admin.userId)}>
                    {t('settings.remove')}
                  </Button>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Collection>

      <div className="flex flex-col gap-2 border-t border-line p-3">
        <label className="text-xs font-medium text-muted" htmlFor={`add-admin-${slug}`}>
          {t('settings.addAdmin')}
        </label>
        <Input
          id={`add-admin-${slug}`}
          value={lookup}
          onChange={(e) => setLookup(e.target.value)}
          placeholder={t('settings.findUser')}
        />

        {candidates.isFetching ? (
          <p className="flex items-center gap-2 text-xs text-faint">
            <Spinner />
            {t('common.loading')}
          </p>
        ) : q.trim().length === 0 ? null : matches.length === 0 ? (
          <p className="text-xs text-faint">{t('settings.noUserMatches')}</p>
        ) : (
          <ul className="vk-enter flex flex-col divide-y divide-line rounded-[--radius-md] border border-line">
            {matches.slice(0, RESULT_LIMIT).map((user) => (
              <li key={user.id} className="flex items-center justify-between gap-3 px-2.5 py-1.5">
                <span className="min-w-0 truncate text-sm">
                  {user.identifier}
                  {user.email ? (
                    <span className="ml-2 text-xs text-faint">{user.email}</span>
                  ) : null}
                </span>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={add.isPending}
                  onClick={() => add.mutate(user.id)}
                >
                  {t('settings.add')}
                </Button>
              </li>
            ))}
          </ul>
        )}

        {matches.length > RESULT_LIMIT ? (
          <p className="text-xs text-faint">
            {t('settings.keepTyping', { count: matches.length - RESULT_LIMIT })}
          </p>
        ) : null}
      </div>

      <p className="px-3 pb-3 text-xs text-faint">{t('settings.adminsHint')}</p>
    </Card>
  );
}
