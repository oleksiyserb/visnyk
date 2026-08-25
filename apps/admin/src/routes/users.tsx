import { useState, type FormEvent } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type UserPage } from '../lib/api.js';
import { formatRelative } from '../lib/format.js';
import { messageFor } from '../lib/errors.js';
import { useDebounced } from '../lib/useDebounced.js';
import { useElevation } from '../components/Elevation.jsx';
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
  MoreActions,
  Table,
} from '../components/ui.jsx';
import { useMe } from './layout.jsx';

export function UsersPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const me = useMe();

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const q = useDebounced(search);
  const users = useInfiniteQuery<UserPage>({
    queryKey: ['users', q, status],
    queryFn: ({ pageParam }) =>
      endpoints.users({ q, status, ...(pageParam ? { before: pageParam as string } : {}) }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });

  // `?? []` twice: an answer that is not the shape we expect must not become a row.
  const rows = users.data?.pages.flatMap((page) => page.users ?? []) ?? [];

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['users'] });
  const onError = (cause: unknown) => setError(messageFor(cause, t));

  const setUserStatus = useMutation({
    mutationFn: ({ id, next }: { id: string; next: 'active' | 'suspended' }) =>
      guard(() => endpoints.setUserStatus(id, next)),
    onSuccess: refresh,
    onError,
  });

  const setServerAdmin = useMutation({
    mutationFn: ({ id, next }: { id: string; next: boolean }) =>
      guard(() => endpoints.setServerAdmin(id, next)),
    onSuccess: refresh,
    onError,
  });

  const revokeSessions = useMutation({
    mutationFn: (id: string) => endpoints.revokeUserSessions(id),
    onSuccess: refresh,
    onError,
  });

  const resetTotp = useMutation({
    mutationFn: (id: string) => guard(() => endpoints.resetUserTotp(id)),
    onSuccess: refresh,
    onError,
  });

  return (
    <div className="flex flex-col gap-3">
      {error ? <Callout>{error}</Callout> : null}

      <Card
        title={t('users.title')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              {t('users.create')}
            </Button>
            <div className="w-64">
              <Input
                placeholder={t('users.search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="w-36">
              <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">{t('users.filterAll')}</option>
                <option value="active">{t('users.filterActive')}</option>
                <option value="suspended">{t('users.filterSuspended')}</option>
              </Select>
            </div>
          </div>
        }
      >
        <Collection query={users} empty={t('users.empty')} isEmpty={rows.length === 0}>
          {() => (
            <Table
              widths={['26%', '17%', '13%', '12%', '32%']}
              head={[t('users.user'), t('users.role'), t('users.access'), t('users.lastLogin'), '']}
            >
              {rows.map((user) => {
                const isSelf = user.id === me.data?.userId;
                return (
                  <Row key={user.id}>
                    {/* Two lines whether or not there is an email, so every row is one height. */}
                    <Cell>
                      <div className="flex items-center gap-2 truncate">
                        <span className="truncate font-medium">{user.identifier}</span>
                        {isSelf ? (
                          <span className="text-xs whitespace-nowrap text-faint">
                            ({t('users.you')})
                          </span>
                        ) : null}
                        {user.status === 'suspended' ? (
                          <Badge tone="danger">{t('status.suspended')}</Badge>
                        ) : null}
                      </div>
                      <div className="truncate text-xs text-faint">
                        {user.email ?? t('common.none')}
                      </div>
                    </Cell>
                    {/* One badge, never a stack: four of them wrapped and rows stopped matching. */}
                    <Cell>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={user.isServerAdmin ? 'accent' : 'neutral'}>
                          {user.isServerAdmin
                            ? t('users.serverAdmin')
                            : user.adminOfCount > 0
                              ? t('users.productAdmin', { count: user.adminOfCount })
                              : t('users.roleMember')}
                        </Badge>
                        {!user.totpEnrolled && (user.isServerAdmin || user.adminOfCount > 0) ? (
                          <span
                            title={t('users.noTotp')}
                            aria-label={t('users.noTotp')}
                            className="text-warning"
                          >
                            &#9888;
                          </span>
                        ) : null}
                      </div>
                    </Cell>
                    <Cell className="truncate text-muted">
                      {t('users.member', { count: user.productCount })}
                    </Cell>
                    <Cell className="truncate text-muted">
                      {formatRelative(user.lastLoginAt) ?? t('users.never')}
                    </Cell>
                    <Cell>
                      <div className="flex flex-nowrap justify-end gap-1.5 whitespace-nowrap">
                        <Button
                          size="sm"
                          onClick={() =>
                            setServerAdmin.mutate({ id: user.id, next: !user.isServerAdmin })
                          }
                          disabled={isSelf && user.isServerAdmin}
                        >
                          {user.isServerAdmin
                            ? t('users.revokeServerAdmin')
                            : t('users.grantServerAdmin')}
                        </Button>
                        <Button
                          size="sm"
                          variant={user.status === 'active' ? 'danger' : 'default'}
                          disabled={isSelf}
                          onClick={() =>
                            setUserStatus.mutate({
                              id: user.id,
                              next: user.status === 'active' ? 'suspended' : 'active',
                            })
                          }
                        >
                          {user.status === 'active' ? t('users.suspend') : t('users.reactivate')}
                        </Button>
                        <MoreActions label={t('common.more')}>
                          <Button size="sm" onClick={() => revokeSessions.mutate(user.id)}>
                            {t('users.revokeSessions')}
                          </Button>
                          {user.totpEnrolled ? (
                            <Button size="sm" onClick={() => resetTotp.mutate(user.id)}>
                              {t('users.resetTotp')}
                            </Button>
                          ) : null}
                        </MoreActions>
                      </div>
                    </Cell>
                  </Row>
                );
              })}
            </Table>
          )}
        </Collection>
      </Card>

      <CreatePersonDialog open={creating} onClose={() => setCreating(false)} />

      {users.hasNextPage ? (
        <div className="flex justify-center">
          <Button onClick={() => void users.fetchNextPage()} disabled={users.isFetchingNextPage}>
            {users.isFetchingNextPage ? <Spinner /> : null}
            {t('users.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * An admin may open an account rather than waiting to be asked. It grants nothing: the
 * person still enrols, or is enrolled, before they can install anything.
 */
function CreatePersonDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      guard(() =>
        endpoints.createUser({
          identifier: identifier.trim(),
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(fullName.trim() ? { fullName: fullName.trim() } : {}),
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      setIdentifier('');
      setEmail('');
      setFullName('');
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
    <Dialog open={open} title={t('users.createTitle')} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        {error ? <Callout>{error}</Callout> : null}
        <Field label={t('users.identifier')} htmlFor="new-identifier">
          <Input
            id="new-identifier"
            required
            minLength={2}
            placeholder={t('account.identifierExample')}
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
        </Field>
        <Field label={t('users.fullName')} htmlFor="new-full-name">
          <Input
            id="new-full-name"
            placeholder={t('account.fullNameExample')}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </Field>
        <Field label={t('account.email')} hint={t('users.createHint')} htmlFor="new-email">
          <Input
            id="new-email"
            type="email"
            placeholder={t('account.emailExample')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={create.isPending}>
            {create.isPending ? <Spinner /> : null}
            {t('users.create')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
